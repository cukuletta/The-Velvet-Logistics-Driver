using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using VelvetDriver.Core;

namespace VelvetDriver.App;

public sealed record StoredProfile(
    string DeviceToken,
    string FullName,
    string DiscordUsername
);

public sealed record AppPrefs(
    string SourceMode = "fivem",
    string? LogPath = null
);

public static class StorageService
{
    public const string ApiBaseUrl = "https://velvet-driver-api.cukuletta.workers.dev";

    private static readonly string AppDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "VelvetDriver"
    );

    private static readonly string ProfilePath = Path.Combine(AppDir, "profile.dat");
    private static readonly string OutboxPath = Path.Combine(AppDir, "outbox.dat");
    private static readonly string PrefsPath = Path.Combine(AppDir, "prefs.json");

    public static string DataDirectory => AppDir;

    private static void EnsureDir() => Directory.CreateDirectory(AppDir);

    public static StoredProfile? LoadProfile()
    {
        if (!File.Exists(ProfilePath)) return null;
        try
        {
            var enc = File.ReadAllBytes(ProfilePath);
            var raw = ProtectedData.Unprotect(enc, null, DataProtectionScope.CurrentUser);
            return JsonSerializer.Deserialize<StoredProfile>(Encoding.UTF8.GetString(raw));
        }
        catch { return null; }
    }

    public static void SaveProfile(StoredProfile profile)
    {
        EnsureDir();
        var raw = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(profile));
        var enc = ProtectedData.Protect(raw, null, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(ProfilePath, enc);
    }

    public static void ClearProfile()
    {
        if (File.Exists(ProfilePath)) File.Delete(ProfilePath);
    }

    public static List<DispatchSubmitRequest> LoadOutbox()
    {
        if (!File.Exists(OutboxPath)) return new List<DispatchSubmitRequest>();
        try
        {
            var enc = File.ReadAllBytes(OutboxPath);
            var raw = ProtectedData.Unprotect(enc, null, DataProtectionScope.CurrentUser);
            return JsonSerializer.Deserialize<List<DispatchSubmitRequest>>(Encoding.UTF8.GetString(raw)) ?? new();
        }
        catch { return new List<DispatchSubmitRequest>(); }
    }

    public static void SaveOutbox(List<DispatchSubmitRequest> items)
    {
        EnsureDir();
        if (items.Count == 0)
        {
            if (File.Exists(OutboxPath)) File.Delete(OutboxPath);
            return;
        }
        var raw = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(items));
        var enc = ProtectedData.Protect(raw, null, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(OutboxPath, enc);
    }

    public static AppPrefs LoadPrefs()
    {
        if (!File.Exists(PrefsPath)) return new AppPrefs();
        try { return JsonSerializer.Deserialize<AppPrefs>(File.ReadAllText(PrefsPath)) ?? new AppPrefs(); }
        catch { return new AppPrefs(); }
    }

    public static void SavePrefs(AppPrefs prefs)
    {
        EnsureDir();
        File.WriteAllText(PrefsPath, JsonSerializer.Serialize(prefs));
    }
}
