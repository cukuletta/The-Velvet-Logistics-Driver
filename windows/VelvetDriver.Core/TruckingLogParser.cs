using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace VelvetDriver.Core;

public enum TruckingEventKind
{
    RouteStarted,
    CrateLoaded,
    CrateUnloaded,
    OrderCompleted,
    RouteCanceled
}

public sealed record ParsedTruckingEvent(
    DateTimeOffset TimestampUtc,
    string LocalTimeText,
    TruckingEventKind Kind,
    int? OrderCounter,
    string RawLine
);

public sealed record TripSummary(
    string DispatchId,
    DateTimeOffset StartedAtUtc,
    DateTimeOffset CompletedAtUtc,
    int LoadedCartons,
    int DeliveredCartons,
    int CompletedRuns,
    int CanceledRuns,
    int? OrderCounterStart,
    int? OrderCounterEnd,
    string Status,
    string SourceMessageHash,
    string MinimalSourceExcerpt
);

public sealed class TruckingLogParser
{
    private static readonly Regex HeaderDateRegex = new(
        @"\[DATE:\s*(\d{2})/([A-Za-zÇĞİÖŞÜçğıöşü]{3})/(\d{4})\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex LineTimeRegex = new(
        @"^\[(\d{2}):(\d{2}):(\d{2})\]\s*(.+)$",
        RegexOptions.Compiled);

    private static readonly Regex CompletedOrderRegex = new(
        @"Şimdiye kadar\s+(\d+)\s+kamyonculuk siparişi tamamladın",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Dictionary<string, int> MonthMap = new(StringComparer.OrdinalIgnoreCase)
    {
        ["JAN"] = 1, ["OCA"] = 1,
        ["FEB"] = 2, ["SUB"] = 2, ["ŞUB"] = 2,
        ["MAR"] = 3,
        ["APR"] = 4, ["NIS"] = 4, ["NİS"] = 4,
        ["MAY"] = 5,
        ["JUN"] = 6, ["HAZ"] = 6,
        ["JUL"] = 7, ["TEM"] = 7,
        ["AUG"] = 8, ["AGU"] = 8, ["AĞU"] = 8,
        ["SEP"] = 9, ["EYL"] = 9,
        ["OCT"] = 10, ["EKI"] = 10, ["EKİ"] = 10,
        ["NOV"] = 11, ["KAS"] = 11,
        ["DEC"] = 12, ["ARA"] = 12
    };

    private static readonly TimeSpan TrOffset = TimeSpan.FromHours(3);

    private DateOnly _currentDate;
    private TimeSpan? _lastTime;
    private readonly HashSet<int> _seenCompletedCounters = new();

    public TruckingLogParser(DateOnly? initialDateTr = null)
    {
        var nowTr = DateTimeOffset.UtcNow.ToOffset(TrOffset);
        _currentDate = initialDateTr ?? DateOnly.FromDateTime(nowTr.DateTime);
    }

    public ParsedTruckingEvent? FeedLine(string? rawLine)
    {
        if (string.IsNullOrWhiteSpace(rawLine)) return null;
        var line = rawLine.Trim();

        var hdr = HeaderDateRegex.Match(line);
        if (hdr.Success && MonthMap.TryGetValue(hdr.Groups[2].Value, out var month))
        {
            var day = int.Parse(hdr.Groups[1].Value, CultureInfo.InvariantCulture);
            var year = int.Parse(hdr.Groups[3].Value, CultureInfo.InvariantCulture);
            _currentDate = new DateOnly(year, month, day);
            _lastTime = null;
            return null;
        }

        var m = LineTimeRegex.Match(line);
        if (!m.Success) return null;

        var hh = int.Parse(m.Groups[1].Value, CultureInfo.InvariantCulture);
        var mm = int.Parse(m.Groups[2].Value, CultureInfo.InvariantCulture);
        var ss = int.Parse(m.Groups[3].Value, CultureInfo.InvariantCulture);
        if (hh > 23 || mm > 59 || ss > 59) return null;

        var time = new TimeSpan(hh, mm, ss);
        var body = m.Groups[4].Value.Trim();

        TruckingEventKind? kind = null;
        int? orderCounter = null;

        if (body.Contains("Tedarikçinin alım noktasına bir harita işareti kondu", StringComparison.OrdinalIgnoreCase))
        {
            kind = TruckingEventKind.RouteStarted;
        }
        else if (body.Contains("Kamyonuna bir kasa yükledin", StringComparison.OrdinalIgnoreCase))
        {
            kind = TruckingEventKind.CrateLoaded;
        }
        else if (body.Contains("Bir kasa boşalttın", StringComparison.OrdinalIgnoreCase))
        {
            kind = TruckingEventKind.CrateUnloaded;
        }
        else
        {
            var comp = CompletedOrderRegex.Match(body);
            if (comp.Success)
            {
                kind = TruckingEventKind.OrderCompleted;
                orderCounter = int.Parse(comp.Groups[1].Value, CultureInfo.InvariantCulture);
            }
            else if (body.Contains("Mevcut kamyonculuk rotanı iptal ettin", StringComparison.OrdinalIgnoreCase) ||
                     body.Contains("Kamyonunu terk ettiğin için sevkiyat rotan iptal edildi", StringComparison.OrdinalIgnoreCase))
            {
                kind = TruckingEventKind.RouteCanceled;
            }
        }

        if (kind is null) return null;

        if (orderCounter is int cnt && !_seenCompletedCounters.Add(cnt))
            return null;

        if (_lastTime.HasValue && time + TimeSpan.FromHours(1) < _lastTime.Value)
        {
            _currentDate = _currentDate.AddDays(1);
        }
        _lastTime = time;

        var timeText = $"{hh:00}:{mm:00}:{ss:00}";
        var localDt = _currentDate.ToDateTime(TimeOnly.FromTimeSpan(time));
        var dto = new DateTimeOffset(localDt, TrOffset).ToUniversalTime();

        return new ParsedTruckingEvent(dto, timeText, kind.Value, orderCounter, line);
    }
}

public sealed class ActiveTripTracker
{
    private readonly List<ParsedTruckingEvent> _events = new();
    private readonly DateTimeOffset _sessionOpenedAtUtc;

    public ActiveTripTracker(DateTimeOffset? openedAtUtc = null)
    {
        _sessionOpenedAtUtc = openedAtUtc ?? DateTimeOffset.UtcNow;
    }
    private static readonly System.Text.RegularExpressions.Regex RemainingSlotRegex = new(@"aracında\s+(\d+)\s+kasa alanı kaldı", System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Compiled);
    private readonly HashSet<int> _currentRunLoadedSlots = new();
    private bool _canAcceptUnload = true;
    private bool _currentRunRouteStarted;
    private int _currentRunLoadedCount;
    private int _currentRunUnloadedCount;
    public int LoadedCartons { get; private set; }
    public int DeliveredCartons { get; private set; }
    public int CompletedRuns { get; private set; }
    public int CanceledRuns { get; private set; }
    public int? OrderCounterStart { get; private set; }
    public int? OrderCounterEnd { get; private set; }
    public IReadOnlyList<ParsedTruckingEvent> Events => _events;

    public bool AddEvent(ParsedTruckingEvent ev)
    {
        if (ev.Kind == TruckingEventKind.CrateLoaded)
        {
            var m = RemainingSlotRegex.Match(ev.RawLine);
            if (m.Success && int.TryParse(m.Groups[1].Value, out var slot) && !_currentRunLoadedSlots.Add(slot))
                return false;
        }
        else if (ev.Kind == TruckingEventKind.CrateUnloaded)
        {
            if (!_canAcceptUnload) return false;
            if (_currentRunRouteStarted && _currentRunLoadedCount > 0 && _currentRunUnloadedCount >= _currentRunLoadedCount)
                return false;
        }

        _events.Add(ev);
        switch (ev.Kind)
        {
            case TruckingEventKind.RouteStarted:
                _canAcceptUnload = true;
                _currentRunRouteStarted = true;
                break;
            case TruckingEventKind.CrateLoaded:
                _canAcceptUnload = true;
                _currentRunLoadedCount++;
                LoadedCartons++;
                break;
            case TruckingEventKind.CrateUnloaded:
                _currentRunLoadedSlots.Clear();
                _currentRunUnloadedCount++;
                DeliveredCartons++;
                break;
            case TruckingEventKind.OrderCompleted:
                _currentRunLoadedSlots.Clear();
                _canAcceptUnload = false;
                _currentRunRouteStarted = false;
                _currentRunLoadedCount = 0;
                _currentRunUnloadedCount = 0;
                CompletedRuns++;
                if (ev.OrderCounter is int c)
                {
                    OrderCounterStart ??= c;
                    OrderCounterEnd = c;
                }
                break;
            case TruckingEventKind.RouteCanceled:
                _currentRunLoadedSlots.Clear();
                _canAcceptUnload = false;
                _currentRunRouteStarted = false;
                _currentRunLoadedCount = 0;
                _currentRunUnloadedCount = 0;
                CanceledRuns++;
                break;
        }
        return true;
    }

    public TripSummary BuildSummary(string? dispatchId = null, DateTimeOffset? closedAtUtc = null)
    {
        var started = _events.Count > 0 ? _events[0].TimestampUtc : _sessionOpenedAtUtc;
        var completed = _events.Count > 0 ? _events[^1].TimestampUtc : (closedAtUtc ?? DateTimeOffset.UtcNow);
        if (completed < started) completed = started;

        var status = CompletedRuns > 0 ? "completed" : (CanceledRuns > 0 ? "canceled" : "incomplete");
        var canonical = string.Join("\n", _events.Select(e => $"{e.TimestampUtc:O}|{e.Kind}|{e.OrderCounter}"));
        if (string.IsNullOrEmpty(canonical)) canonical = $"{started:O}|empty";

        var hashBytes = SHA256.HashData(Encoding.UTF8.GetBytes(canonical));
        var hashHex = Convert.ToHexString(hashBytes).ToLowerInvariant();
        var excerpt = $"Koşu:{CompletedRuns}, İptal:{CanceledRuns}, Yük:{LoadedCartons}, Teslim:{DeliveredCartons}, Sayaç:{OrderCounterStart?.ToString() ?? "-"}-{OrderCounterEnd?.ToString() ?? "-"}";

        return new TripSummary(
            dispatchId ?? Guid.NewGuid().ToString("N"),
            started,
            completed,
            LoadedCartons,
            DeliveredCartons,
            CompletedRuns,
            CanceledRuns,
            OrderCounterStart,
            OrderCounterEnd,
            status,
            hashHex,
            excerpt
        );
    }
}
