using System.Collections.Concurrent;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace VelvetDriver.Core;

public sealed class DomLineTracker
{
    private readonly List<string> _history = new();
    private bool _initialized;

    public IReadOnlyList<int> FeedSnapshot(IReadOnlyList<string> currKeys)
    {
        if (!_initialized)
        {
            _initialized = true;
            _history.AddRange(currKeys);
            TrimHistory();
            return Array.Empty<int>();
        }

        if (currKeys.Count == 0) return Array.Empty<int>();

        var startIdx = FindNewTailStart(_history, currKeys);
        if (startIdx >= currKeys.Count) return Array.Empty<int>();

        var emitted = new List<int>();
        for (int i = startIdx; i < currKeys.Count; i++)
        {
            _history.Add(currKeys[i]);
            emitted.Add(i);
        }
        TrimHistory();
        return emitted;
    }

    private void TrimHistory()
    {
        if (_history.Count > 500)
            _history.RemoveRange(0, _history.Count - 500);
    }

    private static int FindNewTailStart(List<string> history, IReadOnlyList<string> curr)
    {
        // 1. Normal durum: history'nin sonu curr'un başıyla örtüşüyor
        int maxOverlap = Math.Min(history.Count, curr.Count);
        for (int k = maxOverlap; k >= 1; k--)
        {
            bool match = true;
            int hStart = history.Count - k;
            for (int i = 0; i < k; i++)
            {
                if (!string.Equals(history[hStart + i], curr[i], StringComparison.Ordinal))
                {
                    match = false;
                    break;
                }
            }
            if (match) return k;
        }

        // 2. Yukarı kaydırma / anlık yenileme: curr tamamen history'nin içinde zaten varsa hiç ekleme
        if (curr.Count >= 2 && ContainsSubsequence(history, curr))
            return curr.Count;

        // 3. Üstten eski satır geri gelmişse: history'nin son k satırının curr içinde bittiği yeri bul
        for (int k = maxOverlap; k >= 2; k--)
        {
            int hStart = history.Count - k;
            for (int cStart = curr.Count - k; cStart >= 0; cStart--)
            {
                bool match = true;
                for (int i = 0; i < k; i++)
                {
                    if (!string.Equals(history[hStart + i], curr[cStart + i], StringComparison.Ordinal))
                    {
                        match = false;
                        break;
                    }
                }
                if (match) return cStart + k;
            }
        }

        return 0;
    }

    private static bool ContainsSubsequence(List<string> haystack, IReadOnlyList<string> needle)
    {
        if (needle.Count > haystack.Count) return false;
        for (int start = haystack.Count - needle.Count; start >= 0; start--)
        {
            bool match = true;
            for (int i = 0; i < needle.Count; i++)
            {
                if (!string.Equals(haystack[start + i], needle[i], StringComparison.Ordinal))
                {
                    match = false;
                    break;
                }
            }
            if (match) return true;
        }
        return false;
    }
}

public sealed class FiveMNuiWatcher : IAsyncDisposable
{
    private static readonly Regex TimePrefixRegex = new(@"^\[?(\d{2}:\d{2}:\d{2})\]?\s*(.*)$", RegexOptions.Compiled);
    private static readonly Regex OnlyTimeRegex = new(@"^\[?(\d{2}:\d{2}:\d{2})\]?$", RegexOptions.Compiled);
    private static readonly TimeSpan TrOffset = TimeSpan.FromHours(3);

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(3) };
    private CancellationTokenSource? _cts;
    private Task? _loopTask;

    public event Action<string>? OnNormalizedLine;
    public event Action<string>? OnStatusChanged;

    public void Start()
    {
        Stop();
        _cts = new CancellationTokenSource();
        _loopTask = Task.Run(() => RunLoopAsync(_cts.Token));
    }

    public void Stop()
    {
        _cts?.Cancel();
        _cts?.Dispose();
        _cts = null;
    }

    private async Task RunLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                var wsUrl = await FindCitizenFxWsUrlAsync(ct);
                if (wsUrl is null)
                {
                    OnStatusChanged?.Invoke("FiveM bekleniyor (oyun açık olmalı)...");
                    await Task.Delay(3000, ct);
                    continue;
                }

                OnStatusChanged?.Invoke("FiveM sohbetine bağlandı (canlı)");
                await MonitorSocketAsync(wsUrl, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                OnStatusChanged?.Invoke($"FiveM yeniden bağlanıyor: {ex.Message}");
                try { await Task.Delay(3000, ct); } catch { break; }
            }
        }
    }

    private async Task<string?> FindCitizenFxWsUrlAsync(CancellationToken ct)
    {
        var json = await _http.GetStringAsync("http://127.0.0.1:13172/json/list", ct);
        using var doc = JsonDocument.Parse(json);
        string? fallback = null;
        foreach (var item in doc.RootElement.EnumerateArray())
        {
            var type = item.TryGetProperty("type", out var t) ? t.GetString() : "";
            var ws = item.TryGetProperty("webSocketDebuggerUrl", out var w) ? w.GetString() : null;
            var url = item.TryGetProperty("url", out var u) ? u.GetString() : "";
            if (string.IsNullOrEmpty(ws) || type != "page") continue;
            if (url is not null && url.Contains("root.html", StringComparison.OrdinalIgnoreCase)) return ws;
            fallback ??= ws;
        }
        return fallback;
    }

    private async Task MonitorSocketAsync(string wsUrl, CancellationToken ct)
    {
        using var ws = new ClientWebSocket();
        await ws.ConnectAsync(new Uri(wsUrl), ct);

        using var sendLock = new SemaphoreSlim(1, 1);
        var nextId = 1;
        var contexts = new ConcurrentDictionary<string, (int ContextId, string? SessionId)>();
        var pendingEvals = new ConcurrentDictionary<int, string>();
        var trackers = new ConcurrentDictionary<string, DomLineTracker>();

        async Task SendCmdAsync(string method, object? @params = null, string? sessionId = null, string? contextKey = null)
        {
            var id = Interlocked.Increment(ref nextId);
            if (method == "Runtime.evaluate" && contextKey is not null) pendingEvals[id] = contextKey;
            var payload = new Dictionary<string, object?> { ["id"] = id, ["method"] = method };
            if (@params is not null) payload["params"] = @params;
            if (!string.IsNullOrEmpty(sessionId)) payload["sessionId"] = sessionId;
            var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload));
            await sendLock.WaitAsync(ct);
            try { await ws.SendAsync(bytes, WebSocketMessageType.Text, true, ct); }
            finally { sendLock.Release(); }
        }

        await SendCmdAsync("Runtime.enable");
        await SendCmdAsync("Target.setAutoAttach", new { autoAttach = true, waitForDebuggerOnStart = false, flatten = true });

        const string jsExpr = """
            (() => {
              try {
                const t = document.body ? document.body.innerText : "";
                if (!t) return "";
                if (t.indexOf("KAMYONCU:") === -1 && t.indexOf("kamyonculuk") === -1 && t.indexOf("rotan") === -1) return "";
                return t;
              } catch { return ""; }
            })()
            """;

        var pollTask = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested && ws.State == WebSocketState.Open)
            {
                foreach (var kv in contexts)
                {
                    await SendCmdAsync("Runtime.evaluate", new
                    {
                        expression = jsExpr,
                        contextId = kv.Value.ContextId,
                        returnByValue = true
                    }, kv.Value.SessionId, kv.Key);
                }
                await Task.Delay(1200, ct);
            }
        }, ct);

        var buf = new byte[16384];
        while (!ct.IsCancellationRequested && ws.State == WebSocketState.Open)
        {
            using var ms = new MemoryStream();
            WebSocketReceiveResult res;
            do
            {
                res = await ws.ReceiveAsync(buf, ct);
                if (res.MessageType == WebSocketMessageType.Close) return;
                ms.Write(buf, 0, res.Count);
            } while (!res.EndOfMessage);

            var text = Encoding.UTF8.GetString(ms.ToArray());
            using var doc = JsonDocument.Parse(text);
            var root = doc.RootElement;

            if (root.TryGetProperty("method", out var mProp))
            {
                var method = mProp.GetString();
                var sessionId = root.TryGetProperty("sessionId", out var sProp) ? sProp.GetString() : null;
                if (method == "Runtime.executionContextCreated" &&
                    root.TryGetProperty("params", out var p) &&
                    p.TryGetProperty("context", out var ctxEl) &&
                    ctxEl.TryGetProperty("id", out var idEl))
                {
                    var isDefault = true;
                    if (ctxEl.TryGetProperty("auxData", out var aux) &&
                        aux.TryGetProperty("isDefault", out var defEl) &&
                        defEl.ValueKind is JsonValueKind.False)
                    {
                        isDefault = false;
                    }
                    if (isDefault)
                    {
                        var cid = idEl.GetInt32();
                        var key = $"{sessionId ?? "root"}:{cid}";
                        contexts[key] = (cid, sessionId);
                    }
                }
                else if (method == "Runtime.executionContextDestroyed" &&
                         root.TryGetProperty("params", out var dp) &&
                         dp.TryGetProperty("executionContextId", out var didEl))
                {
                    var key = $"{sessionId ?? "root"}:{didEl.GetInt32()}";
                    contexts.TryRemove(key, out _);
                    trackers.TryRemove(key, out _);
                }
                else if (method == "Target.attachedToTarget" &&
                         root.TryGetProperty("params", out var tp) &&
                         tp.TryGetProperty("sessionId", out var sidEl))
                {
                    var childSid = sidEl.GetString();
                    if (!string.IsNullOrEmpty(childSid))
                        await SendCmdAsync("Runtime.enable", null, childSid);
                }
            }
            else if (root.TryGetProperty("id", out var ridEl) &&
                     pendingEvals.TryRemove(ridEl.GetInt32(), out var ctxKey) &&
                     root.TryGetProperty("result", out var resEl) &&
                     resEl.TryGetProperty("result", out var inner) &&
                     inner.TryGetProperty("value", out var valEl) &&
                     valEl.ValueKind == JsonValueKind.String)
            {
                var rawText = valEl.GetString() ?? "";
                if (string.IsNullOrEmpty(rawText)) continue;
                ProcessDomText(ctxKey, rawText, trackers);
            }
        }

        await pollTask;
    }

    private void ProcessDomText(string ctxKey, string rawText, ConcurrentDictionary<string, DomLineTracker> trackers)
    {
        var current = ExtractRelevantLines(rawText);
        var tracker = trackers.GetOrAdd(ctxKey, _ => new DomLineTracker());
        var currKeys = current.Select(x => x.CompareKey).ToList();
        foreach (var i in tracker.FeedSnapshot(currKeys))
        {
            var item = current[i];
            var timeStr = item.DomTime ?? DateTimeOffset.UtcNow.ToOffset(TrOffset).ToString("HH:mm:ss");
            OnNormalizedLine?.Invoke($"[{timeStr}] {item.Body}");
        }
    }

    private static List<(string CompareKey, string? DomTime, string Body)> ExtractRelevantLines(string rawText)
    {
        var result = new List<(string, string?, string)>();
        var lines = rawText.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        string? pendingTime = null;
        foreach (var l in lines)
        {
            var onlyT = OnlyTimeRegex.Match(l);
            if (onlyT.Success)
            {
                pendingTime = onlyT.Groups[1].Value;
                continue;
            }

            var tm = TimePrefixRegex.Match(l);
            if (tm.Success)
            {
                var body = tm.Groups[2].Value.Trim();
                if (IsTruckingRelevant(body))
                {
                    result.Add(($"{tm.Groups[1].Value}|{body}", tm.Groups[1].Value, body));
                }
                pendingTime = null;
            }
            else if (IsTruckingRelevant(l))
            {
                result.Add(($"{pendingTime ?? ""}|{l}", pendingTime, l));
                pendingTime = null;
            }
            else
            {
                pendingTime = null;
            }
        }
        return result;
    }

    private static bool IsTruckingRelevant(string line) =>
        line.Contains("KAMYONCU:", StringComparison.OrdinalIgnoreCase) ||
        line.Contains("kamyonculuk", StringComparison.OrdinalIgnoreCase) ||
        line.Contains("rotan", StringComparison.OrdinalIgnoreCase);

    public async ValueTask DisposeAsync()
    {
        Stop();
        if (_loopTask is not null)
        {
            try { await _loopTask; } catch { }
        }
        _http.Dispose();
    }
}

public sealed class FileLogWatcher : IDisposable
{
    private readonly string _path;
    private readonly bool _isDirectory;
    private CancellationTokenSource? _cts;

    public event Action<string>? OnLine;
    public event Action<string>? OnStatusChanged;

    public FileLogWatcher(string path)
    {
        _path = path;
        _isDirectory = Directory.Exists(path);
    }

    public void Start()
    {
        Stop();
        _cts = new CancellationTokenSource();
        Task.Run(() => WatchLoopAsync(_cts.Token));
    }

    public void Stop()
    {
        _cts?.Cancel();
        _cts?.Dispose();
        _cts = null;
    }

    private string? ResolveTargetFile()
    {
        if (!_isDirectory) return File.Exists(_path) ? _path : null;
        return Directory.GetFiles(_path, "*.txt")
            .Select(f => new FileInfo(f))
            .OrderByDescending(f => f.LastWriteTimeUtc)
            .FirstOrDefault()?.FullName;
    }

    private async Task WatchLoopAsync(CancellationToken ct)
    {
        string? currentFile = null;
        long offset = 0;
        var initialSeekDone = false;

        while (!ct.IsCancellationRequested)
        {
            try
            {
                var target = ResolveTargetFile();
                if (string.IsNullOrEmpty(target))
                {
                    OnStatusChanged?.Invoke("Log dosyası bekleniyor...");
                    await Task.Delay(2000, ct);
                    continue;
                }

                if (!string.Equals(target, currentFile, StringComparison.OrdinalIgnoreCase))
                {
                    currentFile = target;
                    offset = initialSeekDone ? 0 : new FileInfo(target).Length;
                    initialSeekDone = true;
                    OnStatusChanged?.Invoke($"Dosya izleniyor: {Path.GetFileName(target)}");
                }

                using var fs = new FileStream(target, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
                if (fs.Length < offset) offset = 0;
                if (fs.Length > offset)
                {
                    fs.Seek(offset, SeekOrigin.Begin);
                    using var sr = new StreamReader(fs, Encoding.UTF8, detectEncodingFromByteOrderMarks: true, leaveOpen: true);
                    while (await sr.ReadLineAsync(ct) is { } line)
                    {
                        OnLine?.Invoke(line);
                    }
                    offset = fs.Position;
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (Exception ex) { OnStatusChanged?.Invoke($"Dosya okuma hatası: {ex.Message}"); }

            try { await Task.Delay(1000, ct); } catch { break; }
        }
    }

    public void Dispose() => Stop();
}
