using VelvetDriver.Core;
using Xunit;

namespace VelvetDriver.Tests;

public class ParserTests
{
    [Fact]
    public void RealLog1_TwoCanceledRuns_ShouldCountZeroDeliveriesAndTwoCancels()
    {
        var lines = new[]
        {
            "[DATE: 03/DEC/2026 | TIME: 12:38:55]",
            "[12:38:57] [BİLGİ] Bir kamyon teslimatı başlatmak için G'ye basabilir veya /startshipment kullanabilirsin.",
            "[12:39:11] [BİLGİ] KAMYONCU: Tedarikçinin alım noktasına bir harita işareti kondu.",
            "[12:39:18] [HATA] Mevcut kamyonculuk rotanı iptal ettin.",
            "[12:39:44] [BİLGİ] KAMYONCU: Tedarikçinin alım noktasına bir harita işareti kondu.",
            "[12:53:56] [HATA] Bir süredir sevkiyat kamyonundan uzaktasın. Ona geri dön ya da kasa teslim etmeye devam et, yoksa rotan yakında iptal edilecek.",
            "[12:56:56] [HATA] Kamyonunu terk ettiğin için sevkiyat rotan iptal edildi."
        };

        var parser = new TruckingLogParser();
        var tracker = new ActiveTripTracker();
        foreach (var l in lines)
        {
            var ev = parser.FeedLine(l);
            if (ev is not null) tracker.AddEvent(ev);
        }

        var sum = tracker.BuildSummary();
        Assert.Equal(0, sum.CompletedRuns);
        Assert.Equal(2, sum.CanceledRuns);
        Assert.Equal(0, sum.DeliveredCartons);
        Assert.Equal("canceled", sum.Status);
    }

    [Fact]
    public void RealLog2_Benson15Crates_ShouldParse15Loaded15DeliveredAndCounter1087()
    {
        var parser = new TruckingLogParser(new DateOnly(2026, 12, 3));
        var tracker = new ActiveTripTracker();

        var lines = new List<string>
        {
            "[12:08:28] [BİLGİ] Bir kamyon teslimatı başlatmak için G'ye basabilir veya /startshipment kullanabilirsin.",
            "[12:08:37] [BİLGİ] KAMYONCU: Tedarikçinin alım noktasına bir harita işareti kondu.",
            "[12:09:41] [BİLGİ]: [03/TEM/2025] (( Trucking sistemini kullandığınız sırada Farming yaparcasına meslek yapmamalısınız. ))"
        };
        for (int rem = 14; rem >= 0; rem--)
            lines.Add($"[12:10:00] [BİLGİ] KAMYONCU: Kamyonuna bir kasa yükledin — aracında {rem} kasa alanı kaldı.");
        for (int rem = 14; rem >= 1; rem--)
        {
            lines.Add("[12:11:30] [BİLGİ] KAMYONCU: Bir kasa boşalttın. Sevkiyat bölgesine git ve devam etmek için Y'ye bas.");
            lines.Add($"[12:11:31] [BİLGİ] KAMYONCU: Kasa teslim edildi. Teslim edilecek {rem} kasa kaldı.");
        }
        lines.Add("[12:11:52] [BİLGİ] KAMYONCU: Bir kasa boşalttın. Sevkiyat bölgesine git ve devam etmek için Y'ye bas.");
        lines.Add("[12:11:53] [BİLGİ] KAMYONCU: Şimdiye kadar 1087 kamyonculuk siparişi tamamladın!");
        lines.Add("[12:12:00] [BİLGİ] Bir kamyon teslimatı başlatmak için G'ye basabilir veya /startshipment kullanabilirsin.");

        foreach (var l in lines)
        {
            var ev = parser.FeedLine(l);
            if (ev is not null) tracker.AddEvent(ev);
        }

        var sum = tracker.BuildSummary();
        Assert.Equal(1, sum.CompletedRuns);
        Assert.Equal(0, sum.CanceledRuns);
        Assert.Equal(15, sum.LoadedCartons);
        Assert.Equal(15, sum.DeliveredCartons);
        Assert.Equal(1087, sum.OrderCounterStart);
        Assert.Equal(1087, sum.OrderCounterEnd);
        Assert.Equal("completed", sum.Status);
    }

    [Fact]
    public void MidnightRollover_AndDuplicateProtection_ShouldWork()
    {
        var parser = new TruckingLogParser(new DateOnly(2026, 12, 1));
        var tracker = new ActiveTripTracker();

        var input = new[]
        {
            "[23:55:00] [BİLGİ] KAMYONCU: Tedarikçinin alım noktasına bir harita işareti kondu.",
            "[00:05:00] [BİLGİ] KAMYONCU: Bir kasa boşalttın. Sevkiyat bölgesine git ve devam etmek için Y'ye bas.",
            "[00:06:00] [BİLGİ] KAMYONCU: Şimdiye kadar 1090 kamyonculuk siparişi tamamladın!",
            "[00:06:00] [BİLGİ] KAMYONCU: Şimdiye kadar 1090 kamyonculuk siparişi tamamladın!"
        };

        foreach (var l in input)
        {
            var ev = parser.FeedLine(l);
            if (ev is not null) tracker.AddEvent(ev);
        }

        var sum = tracker.BuildSummary();
        Assert.Equal(1, sum.CompletedRuns);
        Assert.Equal(1, sum.DeliveredCartons);
        Assert.True(sum.CompletedAtUtc > sum.StartedAtUtc);
        Assert.Equal(new DateTime(2026, 12, 1, 21, 6, 0, DateTimeKind.Utc), sum.CompletedAtUtc.UtcDateTime);
    }
}
