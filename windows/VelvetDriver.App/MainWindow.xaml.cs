using System.IO;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Microsoft.Win32;
using VelvetDriver.Core;

namespace VelvetDriver.App;

public partial class MainWindow : Window
{
    private readonly ApiClient _api = new(StorageService.ApiBaseUrl);
    private readonly DispatcherTimer _clockTimer = new() { Interval = TimeSpan.FromSeconds(1) };
    private StoredProfile? _profile;
    private DeviceConfigResponse? _config;
    private CancellationTokenSource? _regPollCts;

    private TruckingLogParser? _activeParser;
    private ActiveTripTracker? _activeTrip;
    private FiveMNuiWatcher? _fiveMWatcher;
    private FileLogWatcher? _fileWatcher;
    private VehicleItem? _tripVehicle;
    private string _tripDispatchType = "partner";
    private int? _tripCompanyId;
    private string? _tripDestinationName;
    private string _tripSourceKind = "velvet_driver_fivem";
    private bool _tripRunning;

    public MainWindow()
    {
        InitializeComponent();
        StoragePathText.Text = $"Yerel veri klasörü: {StorageService.DataDirectory}";
        UpdateClock();
        _clockTimer.Tick += (_, _) => UpdateClock();
        _clockTimer.Start();
        Loaded += MainWindow_Loaded;
    }

    private void UpdateClock()
    {
        var tr = DateTimeOffset.UtcNow.ToOffset(TimeSpan.FromHours(3));
        EldClockText.Text = $"{tr:dd.MM.yyyy • HH:mm:ss} TR";
    }

    private void LoadLogos()
    {
        try
        {
            var bmp = new BitmapImage(new Uri("pack://application:,,,/Assets/logo.png", UriKind.Absolute));
            LogoBgImage.Source = bmp;
            RegLogoImage.Source = bmp;
            HeaderLogoImage.Source = bmp;
            Icon = bmp;
        }
        catch { }
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        LoadLogos();
        var prefs = StorageService.LoadPrefs();
        if (prefs.SourceMode == "file") SourceFileRadio.IsChecked = true;
        if (!string.IsNullOrWhiteSpace(prefs.LogPath)) LogPathBox.Text = prefs.LogPath;

        _profile = StorageService.LoadProfile();
        if (_profile is null || string.IsNullOrWhiteSpace(_profile.DeviceToken))
        {
            ShowRegistrationScreen();
        }
        else
        {
            await EnterMainScreenAsync();
        }
    }

    private void ShowRegistrationScreen()
    {
        MainPanel.Visibility = Visibility.Collapsed;
        RegistrationPanel.Visibility = Visibility.Visible;
        RegCodeCard.Visibility = Visibility.Collapsed;
        RegStartBtn.IsEnabled = true;
        SetBezelStatus(false);
    }

    private async Task EnterMainScreenAsync()
    {
        RegistrationPanel.Visibility = Visibility.Collapsed;
        MainPanel.Visibility = Visibility.Visible;
        SetBezelStatus(false);
        UpdateOutboxButton();
        await RefreshConfigAsync();
        await RefreshStatsAsync();
        await TryFlushOutboxAsync(silent: true);
    }

    private void SetBezelStatus(bool recording)
    {
        if (recording)
        {
            BezelStatusDot.Fill = new SolidColorBrush(Color.FromRgb(239, 68, 68));
            BezelStatusText.Text = "VELVET ELD • SÜRÜŞ KAYDI AKTİF";
        }
        else
        {
            BezelStatusDot.Fill = new SolidColorBrush(Color.FromRgb(34, 197, 94));
            BezelStatusText.Text = "VELVET ELD • SİSTEM HAZIR";
        }
    }

    // ---------------------------------------------------------------- Kayıt Akışı
    private async void RegStartBtn_Click(object sender, RoutedEventArgs e)
    {
        var fullName = RegFullNameBox.Text.Trim();
        var discordUser = RegDiscordBox.Text.Trim().TrimStart('@');
        if (!int.TryParse(RegCounterBox.Text.Trim(), out var counter) || counter < 0)
        {
            MessageBox.Show("Teslimat sayacı 0 veya daha büyük bir tam sayı olmalı.", "Hata", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        RegStartBtn.IsEnabled = false;
        try
        {
            var start = await _api.StartRegistrationAsync(fullName, discordUser, counter);
            RegCodeText.Text = $"/kayit kod:{start.Code}";
            RegCodeCard.Visibility = Visibility.Visible;
            RegStatusText.Text = "Discord'da bu komutu yaz. Yönetici onayı bekleniyor...";
            StartRegistrationPolling(start.RegistrationId, start.PollSecret, fullName, discordUser);
        }
        catch (Exception ex)
        {
            RegStartBtn.IsEnabled = true;
            MessageBox.Show(ex.Message, "Kayıt Başlatılamadı", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void StartRegistrationPolling(int regId, string pollSecret, string fullName, string discordUser)
    {
        _regPollCts?.Cancel();
        _regPollCts = new CancellationTokenSource();
        var ct = _regPollCts.Token;

        _ = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    await Task.Delay(3500, ct);
                    var st = await _api.GetRegistrationStatusAsync(regId, pollSecret, ct);
                    if (st.Status == "awaiting_discord")
                    {
                        Dispatcher.Invoke(() => RegStatusText.Text = "Discord'da /kayit komutu bekleniyor...");
                    }
                    else if (st.Status == "pending")
                    {
                        Dispatcher.Invoke(() => RegStatusText.Text = "Kod alındı! Yönetici onayı bekleniyor...");
                    }
                    else if (st.Status == "approved" && !string.IsNullOrEmpty(st.DeviceToken))
                    {
                        var profile = new StoredProfile(st.DeviceToken, fullName, discordUser);
                        StorageService.SaveProfile(profile);
                        _profile = profile;
                        await Dispatcher.InvokeAsync(async () => await EnterMainScreenAsync());
                        break;
                    }
                    else if (st.Status == "rejected")
                    {
                        Dispatcher.Invoke(() =>
                        {
                            RegStatusText.Text = "Kaydın yönetici tarafından reddedildi.";
                            RegStartBtn.IsEnabled = true;
                        });
                        break;
                    }
                    else if (st.Status == "expired")
                    {
                        Dispatcher.Invoke(() =>
                        {
                            RegStatusText.Text = "Kodun süresi doldu. Tekrar kayıt başlat.";
                            RegStartBtn.IsEnabled = true;
                        });
                        break;
                    }
                }
                catch (OperationCanceledException) { break; }
                catch { }
            }
        }, ct);
    }

    private void CopyRegCmdBtn_Click(object sender, RoutedEventArgs e)
    {
        Clipboard.SetText(RegCodeText.Text);
        RegStatusText.Text = "Komut panoya kopyalandı! Discord'a yapıştırıp gönder.";
    }

    private void RegCancelBtn_Click(object sender, RoutedEventArgs e)
    {
        _regPollCts?.Cancel();
        RegCodeCard.Visibility = Visibility.Collapsed;
        RegStartBtn.IsEnabled = true;
    }

    // ---------------------------------------------------------------- Yapılandırma ve İstatistikler
    private async Task RefreshConfigAsync()
    {
        if (_profile is null) return;
        try
        {
            _config = await _api.GetConfigAsync(_profile.DeviceToken);
            DriverHeaderTitle.Text = $"{_config.Driver.FullName} • {_config.Driver.RankName ?? "Şoför"}";
            var maxCap = _config.Vehicles.Where(v => v.Eligible).Select(v => v.CapacityCartons).DefaultIfEmpty(5).Max();
            DriverCounterText.Text = $"Güncel Sayaç: {_config.Driver.CurrentCounter} teslimat • Maks. izinli araç: {maxCap} koli";

            var prevVehCode = (VehicleCombo.SelectedItem as VehicleItem)?.VehicleCode;
            VehicleCombo.ItemsSource = _config.Vehicles;
            VehicleCombo.SelectedItem = _config.Vehicles.FirstOrDefault(v => v.VehicleCode == prevVehCode && v.Eligible)
                ?? _config.Vehicles.LastOrDefault(v => v.Eligible)
                ?? _config.Vehicles.FirstOrDefault();

            var prevCompId = (CompanyCombo.SelectedItem as CompanyItem)?.Id;
            CompanyCombo.ItemsSource = _config.Companies;
            CompanyCombo.SelectedItem = _config.Companies.FirstOrDefault(c => c.Id == prevCompId)
                ?? _config.Companies.FirstOrDefault();
        }
        catch (ApiErrorException ex) when (ex.StatusCode == 401)
        {
            StorageService.ClearProfile();
            _profile = null;
            MessageBox.Show("Cihaz erişimin iptal edilmiş veya geçersiz. Yeniden kayıt olmalısın.", "Yetki", MessageBoxButton.OK, MessageBoxImage.Warning);
            ShowRegistrationScreen();
        }
        catch (Exception ex)
        {
            WatcherStatusText.Text = $"Sunucu bağlantısı alınamadı (çevrimdışı mod): {ex.Message}";
        }
    }

    private async Task RefreshStatsAsync()
    {
        if (_profile is null) return;
        try
        {
            var stats = await _api.GetStatsAsync(_profile.DeviceToken);
            TodayStatsText.Text = $"{stats.Today.Tours} tur • {stats.Today.Runs} koşu • {stats.Today.Cartons} koli";
            WeekStatsText.Text = $"{stats.Week.Tours} tur • {stats.Week.Runs} koşu • {stats.Week.Cartons} koli";
            RecentTripsGrid.ItemsSource = stats.Recent;
        }
        catch { }
    }

    private async void RefreshConfigBtn_Click(object sender, RoutedEventArgs e)
    {
        await RefreshConfigAsync();
        await RefreshStatsAsync();
    }

    private async void RefreshStatsBtn_Click(object sender, RoutedEventArgs e) => await RefreshStatsAsync();

    // ---------------------------------------------------------------- Sürüş / Tur Kontrolleri
    private void TargetMode_Changed(object sender, RoutedEventArgs e)
    {
        if (CompanyCombo is null || FreeMarketBox is null) return;
        var isPartner = PartnerRadio.IsChecked == true;
        CompanyCombo.Visibility = isPartner ? Visibility.Visible : Visibility.Collapsed;
        FreeMarketBox.Visibility = isPartner ? Visibility.Collapsed : Visibility.Visible;
    }

    private void SourceMode_Changed(object sender, RoutedEventArgs e)
    {
        if (FilePickerPanel is null) return;
        var isFile = SourceFileRadio.IsChecked == true;
        FilePickerPanel.Visibility = isFile ? Visibility.Visible : Visibility.Collapsed;
        StorageService.SavePrefs(new AppPrefs(isFile ? "file" : "fivem", LogPathBox.Text));
    }

    private void BrowseFolderBtn_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFolderDialog { Title = "Chatlog klasörünü seç" };
        if (dlg.ShowDialog() == true)
        {
            LogPathBox.Text = dlg.FolderName;
            StorageService.SavePrefs(new AppPrefs("file", dlg.FolderName));
        }
    }

    private void BrowseFileBtn_Click(object sender, RoutedEventArgs e)
    {
        var dlg = new OpenFileDialog { Title = "Chatlog .txt dosyası seç", Filter = "Metin Dosyası (*.txt)|*.txt|Tüm Dosyalar (*.*)|*.*" };
        if (dlg.ShowDialog() == true)
        {
            LogPathBox.Text = dlg.FileName;
            StorageService.SavePrefs(new AppPrefs("file", dlg.FileName));
        }
    }

    private void StartTripBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_tripRunning) return;
        if (VehicleCombo.SelectedItem is not VehicleItem veh)
        {
            MessageBox.Show("Lütfen önce araç seç.", "Uyarı", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        if (!veh.Eligible)
        {
            MessageBox.Show($"Güncel sayacın bu araç için yeterli değil.\nGereken: {veh.MinDeliveries}+ teslimat.", "Araç Seviyesi Yetersiz", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        if (PartnerRadio.IsChecked == true)
        {
            if (CompanyCombo.SelectedItem is not CompanyItem comp)
            {
                MessageBox.Show("Aktif iş ortağı bulunamadı. Anlaşmalı iş yoksa Serbest Piyasa seçebilirsin.", "Uyarı", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            _tripDispatchType = "partner";
            _tripCompanyId = comp.Id;
            _tripDestinationName = comp.Name;
        }
        else
        {
            var dest = FreeMarketBox.Text.Trim();
            if (dest.Length < 2)
            {
                MessageBox.Show("Serbest piyasa için teslimat yapılan işletme adını yaz (örn: 24/7 Market).", "Uyarı", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            _tripDispatchType = "free_market";
            _tripCompanyId = null;
            _tripDestinationName = dest;
        }

        var useFile = SourceFileRadio.IsChecked == true;
        if (useFile && string.IsNullOrWhiteSpace(LogPathBox.Text))
        {
            MessageBox.Show("Lütfen izlenecek .txt dosyasını veya klasörünü seç.", "Uyarı", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        _tripVehicle = veh;
        _activeParser = new TruckingLogParser();
        _activeTrip = new ActiveTripTracker();
        LiveLogList.Items.Clear();
        UpdateLiveCounters();

        if (useFile)
        {
            _tripSourceKind = "velvet_driver_file";
            _fileWatcher = new FileLogWatcher(LogPathBox.Text);
            _fileWatcher.OnStatusChanged += s => Dispatcher.Invoke(() => WatcherStatusText.Text = s);
            _fileWatcher.OnLine += line => Dispatcher.Invoke(() => HandleIncomingLine(line));
            _fileWatcher.Start();
        }
        else
        {
            _tripSourceKind = "velvet_driver_fivem";
            _fiveMWatcher = new FiveMNuiWatcher();
            _fiveMWatcher.OnStatusChanged += s => Dispatcher.Invoke(() => WatcherStatusText.Text = s);
            _fiveMWatcher.OnNormalizedLine += line => Dispatcher.Invoke(() => HandleIncomingLine(line));
            _fiveMWatcher.Start();
        }

        _tripRunning = true;
        SetBezelStatus(true);
        StartTripBtn.IsEnabled = false;
        StopTripBtn.IsEnabled = true;
        VehicleCombo.IsEnabled = false;
        CompanyCombo.IsEnabled = false;
        FreeMarketBox.IsEnabled = false;
        PartnerRadio.IsEnabled = false;
        FreeMarketRadio.IsEnabled = false;
    }

    private void HandleIncomingLine(string line)
    {
        if (_activeParser is null || _activeTrip is null) return;
        var ev = _activeParser.FeedLine(line);
        if (ev is null) return;
        if (!_activeTrip.AddEvent(ev)) return;
        LiveLogList.Items.Insert(0, ev.RawLine);
        UpdateLiveCounters();
    }

    private void UpdateLiveCounters()
    {
        LiveRunsText.Text = (_activeTrip?.CompletedRuns ?? 0).ToString();
        LiveLoadedText.Text = (_activeTrip?.LoadedCartons ?? 0).ToString();
        LiveDeliveredText.Text = (_activeTrip?.DeliveredCartons ?? 0).ToString();
        LiveCanceledText.Text = (_activeTrip?.CanceledRuns ?? 0).ToString();
    }

    private async void StopTripBtn_Click(object sender, RoutedEventArgs e)
    {
        if (!_tripRunning || _activeTrip is null || _tripVehicle is null || _profile is null) return;

        await StopWatchersAsync();
        _tripRunning = false;
        SetBezelStatus(false);
        StartTripBtn.IsEnabled = true;
        StopTripBtn.IsEnabled = false;
        VehicleCombo.IsEnabled = true;
        CompanyCombo.IsEnabled = true;
        FreeMarketBox.IsEnabled = true;
        PartnerRadio.IsEnabled = true;
        FreeMarketRadio.IsEnabled = true;
        WatcherStatusText.Text = "Durum: Tur durduruldu.";

        var summary = _activeTrip.BuildSummary();
        if (summary.CompletedRuns == 0 && summary.CanceledRuns == 0)
        {
            MessageBox.Show("Bu turda hiçbir kamyonculuk olayı yakalanmadı, sunucuya gönderilmedi.", "Bilgi", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        var confirm = MessageBox.Show(
            $"Tur Özeti:\n" +
            $"• Hedef: {_tripDestinationName}\n" +
            $"• Araç: {_tripVehicle.DisplayName}\n" +
            $"• Tamamlanan Koşu: {summary.CompletedRuns}\n" +
            $"• İptal Edilen: {summary.CanceledRuns}\n" +
            $"• Yüklenen / Teslim Edilen Koli: {summary.LoadedCartons} / {summary.DeliveredCartons}\n\n" +
            $"Sunucuya (#sevkiyat-logları) gönderilsin mi?",
            "Turu Bitir ve Gönder",
            MessageBoxButton.YesNo,
            MessageBoxImage.Question);

        if (confirm != MessageBoxResult.Yes) return;

        var req = BuildDispatchRequest(summary);
        await SendOrQueueDispatchAsync(req);
    }

    private async void TestFileBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_tripRunning)
        {
            MessageBox.Show("Önce aktif turu bitir.", "Uyarı", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        if (VehicleCombo.SelectedItem is not VehicleItem veh)
        {
            MessageBox.Show("Önce araç seç.", "Uyarı", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        string dtype = "partner";
        int? compId = null;
        string destName;
        if (PartnerRadio.IsChecked == true)
        {
            if (CompanyCombo.SelectedItem is not CompanyItem comp)
            {
                MessageBox.Show("Önce iş ortağı seç veya Serbest Piyasa yaz.", "Uyarı", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            compId = comp.Id;
            destName = comp.Name;
        }
        else
        {
            destName = FreeMarketBox.Text.Trim();
            if (destName.Length < 2)
            {
                MessageBox.Show("Serbest piyasa hedef adını yaz.", "Uyarı", MessageBoxButton.OK, MessageBoxImage.Warning);
                return;
            }
            dtype = "free_market";
        }

        var dlg = new OpenFileDialog { Title = "Gönderilecek .txt log dosyasını seç", Filter = "Metin Dosyası (*.txt)|*.txt" };
        if (dlg.ShowDialog() != true) return;

        var parser = new TruckingLogParser();
        var tracker = new ActiveTripTracker();
        LiveLogList.Items.Clear();
        foreach (var line in File.ReadLines(dlg.FileName))
        {
            var ev = parser.FeedLine(line);
            if (ev is not null)
            {
                tracker.AddEvent(ev);
                LiveLogList.Items.Insert(0, ev.RawLine);
            }
        }
        _activeTrip = tracker;
        UpdateLiveCounters();

        var sum = tracker.BuildSummary();
        if (sum.CompletedRuns == 0 && sum.CanceledRuns == 0)
        {
            MessageBox.Show("Dosyada kamyonculuk satırı bulunamadı.", "Sonuç", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }

        var ask = MessageBox.Show(
            $"Dosya Analizi:\n" +
            $"• Tamamlanan Koşu: {sum.CompletedRuns} | İptal: {sum.CanceledRuns}\n" +
            $"• Yüklenen / Teslim: {sum.LoadedCartons} / {sum.DeliveredCartons} koli\n" +
            $"• Sayaç: {sum.OrderCounterStart?.ToString() ?? "-"} → {sum.OrderCounterEnd?.ToString() ?? "-"}\n\n" +
            $"Bu kaydı #sevkiyat-logları kanalına göndermek ister misin?",
            ".txt Log Gönderimi",
            MessageBoxButton.YesNo,
            MessageBoxImage.Question);

        if (ask == MessageBoxResult.Yes)
        {
            _tripVehicle = veh;
            _tripDispatchType = dtype;
            _tripCompanyId = compId;
            _tripDestinationName = destName;
            _tripSourceKind = "velvet_driver_txt_upload";
            await SendOrQueueDispatchAsync(BuildDispatchRequest(sum));
        }
    }

    private DispatchSubmitRequest BuildDispatchRequest(TripSummary sum) => new(
        sum.DispatchId,
        sum.SourceMessageHash,
        _tripDispatchType,
        _tripVehicle!.VehicleCode,
        _tripCompanyId,
        _tripDispatchType == "free_market" ? _tripDestinationName : null,
        sum.StartedAtUtc.ToString("O"),
        sum.CompletedAtUtc.ToString("O"),
        sum.LoadedCartons,
        sum.DeliveredCartons,
        sum.CompletedRuns,
        sum.CanceledRuns,
        sum.OrderCounterStart,
        sum.OrderCounterEnd,
        sum.Status,
        _tripSourceKind,
        sum.MinimalSourceExcerpt,
        "1.1.0"
    );

    private async Task SendOrQueueDispatchAsync(DispatchSubmitRequest req)
    {
        if (_profile is null) return;
        try
        {
            var res = await _api.SubmitDispatchAsync(_profile.DeviceToken, req);
            var warnText = res.Warnings.Count > 0 ? $"\n\nUyarılar:\n- {string.Join("\n- ", res.Warnings)}" : "";
            MessageBox.Show($"Sevkiyat (#{res.Id}) sunucuya gönderildi ✅{warnText}", "Gönderildi", MessageBoxButton.OK, MessageBoxImage.Information);
            await RefreshConfigAsync();
            await RefreshStatsAsync();
        }
        catch (Exception ex)
        {
            var box = StorageService.LoadOutbox();
            box.Add(req);
            StorageService.SaveOutbox(box);
            UpdateOutboxButton();
            MessageBox.Show($"İnternet/sunucu hatası: {ex.Message}\n\nKayıt şifreli olarak bilgisayara alındı; bağlantı gelince 'Bekleyenleri Gönder' ile iletilecek.", "Kuyruğa Alındı", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
    }

    private void UpdateOutboxButton()
    {
        var count = StorageService.LoadOutbox().Count;
        SyncOutboxBtn.Visibility = count > 0 ? Visibility.Visible : Visibility.Collapsed;
        SyncOutboxBtn.Content = $"Bekleyenleri Gönder ({count})";
    }

    private async void SyncOutboxBtn_Click(object sender, RoutedEventArgs e) => await TryFlushOutboxAsync(silent: false);

    private async Task TryFlushOutboxAsync(bool silent)
    {
        if (_profile is null) return;
        var items = StorageService.LoadOutbox();
        if (items.Count == 0) return;

        var remaining = new List<DispatchSubmitRequest>();
        var sentCount = 0;
        foreach (var item in items)
        {
            try
            {
                await _api.SubmitDispatchAsync(_profile.DeviceToken, item);
                sentCount++;
            }
            catch
            {
                remaining.Add(item);
            }
        }
        StorageService.SaveOutbox(remaining);
        UpdateOutboxButton();
        if (sentCount > 0)
        {
            await RefreshConfigAsync();
            await RefreshStatsAsync();
        }
        if (!silent)
        {
            MessageBox.Show($"{sentCount} bekleyen sevkiyat gönderildi. Kalan: {remaining.Count}", "Senkronizasyon", MessageBoxButton.OK, MessageBoxImage.Information);
        }
    }

    private async void ResetDeviceBtn_Click(object sender, RoutedEventArgs e)
    {
        if (MessageBox.Show("Bu bilgisayardaki cihaz anahtarı silinsin ve yeniden kayıt ekranına dönülsün mü?", "Onay", MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes)
            return;
        await StopWatchersAsync();
        _tripRunning = false;
        StorageService.ClearProfile();
        _profile = null;
        ShowRegistrationScreen();
    }

    private async Task StopWatchersAsync()
    {
        if (_fiveMWatcher is not null)
        {
            await _fiveMWatcher.DisposeAsync();
            _fiveMWatcher = null;
        }
        if (_fileWatcher is not null)
        {
            _fileWatcher.Dispose();
            _fileWatcher = null;
        }
    }

    protected override async void OnClosed(EventArgs e)
    {
        _clockTimer.Stop();
        _regPollCts?.Cancel();
        await StopWatchersAsync();
        base.OnClosed(e);
    }
}
