using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace VelvetDriver.Core;

public sealed record StartRegResponse(
    [property: JsonPropertyName("registration_id")] int RegistrationId,
    [property: JsonPropertyName("code")] string Code,
    [property: JsonPropertyName("poll_secret")] string PollSecret,
    [property: JsonPropertyName("expires_at")] string ExpiresAt
);

public sealed record RegStatusResponse(
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("device_token")] string? DeviceToken
);

public sealed record DriverInfo(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("full_name")] string FullName,
    [property: JsonPropertyName("discord_username")] string? DiscordUsername,
    [property: JsonPropertyName("rank_name")] string? RankName,
    [property: JsonPropertyName("counter_baseline")] int? CounterBaseline,
    [property: JsonPropertyName("current_counter")] int CurrentCounter
);

public sealed record VehicleItem(
    [property: JsonPropertyName("vehicle_code")] string VehicleCode,
    [property: JsonPropertyName("display_name")] string DisplayName,
    [property: JsonPropertyName("capacity_cartons")] int CapacityCartons,
    [property: JsonPropertyName("min_deliveries")] int MinDeliveries,
    [property: JsonPropertyName("eligible")] bool Eligible
)
{
    public string Label => Eligible
        ? $"{DisplayName} (Maks {CapacityCartons} koli)"
        : $"🔒 {DisplayName} (Gereken: {MinDeliveries}+ teslimat)";
}

public sealed record CompanyItem(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("code")] string Code,
    [property: JsonPropertyName("name")] string Name
);

public sealed record DeviceConfigResponse(
    [property: JsonPropertyName("driver")] DriverInfo Driver,
    [property: JsonPropertyName("vehicles")] List<VehicleItem> Vehicles,
    [property: JsonPropertyName("companies")] List<CompanyItem> Companies,
    [property: JsonPropertyName("free_market_enabled")] bool FreeMarketEnabled
);

public sealed record PeriodTotals(
    [property: JsonPropertyName("cartons")] int Cartons,
    [property: JsonPropertyName("runs")] int Runs,
    [property: JsonPropertyName("tours")] int Tours
);

public sealed record RecentDispatchItem(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("dispatch_type")] string DispatchType,
    [property: JsonPropertyName("company_name_snapshot")] string CompanyName,
    [property: JsonPropertyName("vehicle_name")] string VehicleName,
    [property: JsonPropertyName("delivered_cartons")] int? DeliveredCartons,
    [property: JsonPropertyName("run_count")] int RunCount,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("verification")] string Verification,
    [property: JsonPropertyName("time_range_tr")] string TimeRangeTr
)
{
    public string VerificationText => Verification switch
    {
        "approved" => "Onaylı",
        "rejected" => "Reddedildi",
        _ => "İncelemede"
    };

    public string TargetLabel => DispatchType == "free_market"
        ? $"Serbest Piyasa ({CompanyName})"
        : CompanyName;
}

public sealed record DeviceStatsResponse(
    [property: JsonPropertyName("current_counter")] int CurrentCounter,
    [property: JsonPropertyName("today")] PeriodTotals Today,
    [property: JsonPropertyName("week")] PeriodTotals Week,
    [property: JsonPropertyName("recent")] List<RecentDispatchItem> Recent
);

public sealed record DispatchSubmitRequest(
    [property: JsonPropertyName("dispatch_id")] string DispatchId,
    [property: JsonPropertyName("source_message_hash")] string SourceMessageHash,
    [property: JsonPropertyName("dispatch_type")] string DispatchType,
    [property: JsonPropertyName("vehicle_code")] string VehicleCode,
    [property: JsonPropertyName("company_id")] int? CompanyId,
    [property: JsonPropertyName("destination_name")] string? DestinationName,
    [property: JsonPropertyName("started_at")] string StartedAt,
    [property: JsonPropertyName("completed_at")] string CompletedAt,
    [property: JsonPropertyName("loaded_cartons")] int LoadedCartons,
    [property: JsonPropertyName("delivered_cartons")] int DeliveredCartons,
    [property: JsonPropertyName("run_count")] int RunCount,
    [property: JsonPropertyName("canceled_count")] int CanceledCount,
    [property: JsonPropertyName("order_counter_start")] int? OrderCounterStart,
    [property: JsonPropertyName("order_counter_end")] int? OrderCounterEnd,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("source_kind")] string SourceKind,
    [property: JsonPropertyName("minimal_source_excerpt")] string MinimalSourceExcerpt,
    [property: JsonPropertyName("parser_version")] string ParserVersion
);

public sealed record DispatchSubmitResponse(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("duplicate")] bool Duplicate,
    [property: JsonPropertyName("verification")] string Verification,
    [property: JsonPropertyName("warnings")] List<string> Warnings
);

public sealed class ApiErrorException : Exception
{
    public int StatusCode { get; }
    public ApiErrorException(int statusCode, string message) : base(message) => StatusCode = statusCode;
}

public sealed class ApiClient
{
    private readonly HttpClient _http;
    private readonly string _baseUrl;

    public ApiClient(string baseUrl, HttpClient? httpClient = null)
    {
        _baseUrl = baseUrl.Trim().TrimEnd('/');
        _http = httpClient ?? new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
    }

    public async Task<StartRegResponse> StartRegistrationAsync(string fullName, string discordUsername, int counter, CancellationToken ct = default)
    {
        var res = await _http.PostAsJsonAsync($"{_baseUrl}/api/register/start", new
        {
            full_name = fullName,
            discord_username = discordUsername,
            counter
        }, ct);
        return await ReadJsonOrThrow<StartRegResponse>(res, ct);
    }

    public async Task<RegStatusResponse> GetRegistrationStatusAsync(int regId, string pollSecret, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, $"{_baseUrl}/api/register/status?id={regId}");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", pollSecret);
        using var res = await _http.SendAsync(req, ct);
        return await ReadJsonOrThrow<RegStatusResponse>(res, ct);
    }

    public async Task<DeviceConfigResponse> GetConfigAsync(string deviceToken, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, $"{_baseUrl}/api/v1/device/config");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", deviceToken);
        using var res = await _http.SendAsync(req, ct);
        return await ReadJsonOrThrow<DeviceConfigResponse>(res, ct);
    }

    public async Task<DeviceStatsResponse> GetStatsAsync(string deviceToken, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, $"{_baseUrl}/api/v1/device/stats");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", deviceToken);
        using var res = await _http.SendAsync(req, ct);
        return await ReadJsonOrThrow<DeviceStatsResponse>(res, ct);
    }

    public async Task<DispatchSubmitResponse> SubmitDispatchAsync(string deviceToken, DispatchSubmitRequest payload, CancellationToken ct = default)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, $"{_baseUrl}/api/v1/dispatches");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", deviceToken);
        req.Content = JsonContent.Create(payload);
        using var res = await _http.SendAsync(req, ct);
        return await ReadJsonOrThrow<DispatchSubmitResponse>(res, ct);
    }

    private static async Task<T> ReadJsonOrThrow<T>(HttpResponseMessage res, CancellationToken ct)
    {
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
        {
            var errMsg = $"Sunucu hatası ({(int)res.StatusCode})";
            try
            {
                using var doc = JsonDocument.Parse(text);
                if (doc.RootElement.TryGetProperty("error", out var e)) errMsg = e.GetString() ?? errMsg;
            }
            catch { }
            throw new ApiErrorException((int)res.StatusCode, errMsg);
        }
        return JsonSerializer.Deserialize<T>(text) ?? throw new InvalidOperationException("Boş sunucu yanıtı.");
    }
}
