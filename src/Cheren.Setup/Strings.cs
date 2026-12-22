using System.Globalization;
using System.Text.Json;
using Cheren.Setup.Core;

namespace Cheren.Setup
{
    /// <summary>Turkish / English texts: Cheren's language setting, else the Windows display language.</summary>
    public static class Strings
    {
        public static readonly bool Turkish = DetectTurkish();

        private static bool DetectTurkish()
        {
            try
            {
                string file = Path.Combine(Host.DataDir, "settings.json");
                if (File.Exists(file))
                {
                    using var doc = JsonDocument.Parse(File.ReadAllText(file));
                    if (doc.RootElement.TryGetProperty("language", out var l) && l.ValueKind == JsonValueKind.String)
                        return l.GetString() == "tr";
                }
            }
            catch { }
            // InvariantGlobalization keeps CultureInfo invariant: ask Windows.
            return GetUserDefaultUILanguage() is 0x041F;
        }

        [System.Runtime.InteropServices.DllImport("kernel32.dll")]
        private static extern ushort GetUserDefaultUILanguage();

        public static string Get(string key, params object[] args)
        {
            var table = Turkish ? Tr : En;
            string s = table.TryGetValue(key, out var v) ? v : En.TryGetValue(key, out var e) ? e : key;
            return args.Length == 0 ? s : string.Format(CultureInfo.InvariantCulture, s, args);
        }

        private static readonly Dictionary<string, string> En = new()
        {
            ["Title"] = "Cheren Setup",
            ["Welcome.Title"] = "Install Cheren's IDE",
            ["Welcome.Subtitle"] = "Visual designer and code editor for Nelian.Forms desktop apps.",
            ["Welcome.Version"] = "Version {0} will be installed.",
            ["Welcome.VersionLoading"] = "Checking the latest version…",
            ["Welcome.VersionFailed"] = "Could not reach the update server.",
            ["Welcome.Location"] = "Install location",
            ["Welcome.Browse"] = "Browse…",
            ["Welcome.Desktop"] = "Create a desktop shortcut",
            ["Welcome.StartMenu"] = "Add to the Start menu",
            ["Welcome.NoAdmin"] = "No administrator rights needed for Cheren itself.",
            ["Welcome.PickFolder"] = "Choose where to install Cheren",
            ["Sdk.Checking"] = "Looking for the .NET SDK…",
            ["Sdk.Ok"] = ".NET SDK found ({0}).",
            ["Sdk.Missing"] = "The .NET 8 SDK was not found. Cheren needs it to build and run your apps.",
            ["Sdk.NoRuntime"] = "The .NET 8 runtime was not found (installed SDKs: {0}). Cheren and the apps it creates need it.",
            ["Sdk.Install"] = "Install the .NET 8 SDK (Microsoft, about 220 MB; Windows asks for administrator permission)",
            ["Sdk.Skip"] = "Without it Cheren will not start. You can install it later from dotnet.microsoft.com.",
            ["Install"] = "Install",
            ["Cancel"] = "Cancel",
            ["Close"] = "Close",
            ["Finish"] = "Finish",
            ["Retry"] = "Try again",
            ["RunAsAdmin"] = "Run as administrator",

            ["Maint.Title"] = "Cheren's IDE is installed",
            ["Maint.Installed"] = "Installed version: {0}",
            ["Maint.Latest"] = "Latest version: {0}",
            ["Maint.UpToDate"] = "You have the latest version.",
            ["Maint.UpdateAvailable"] = "An update is available.",
            ["Maint.Location"] = "Location: {0}",
            ["Maint.Update"] = "Update",
            ["Maint.Repair"] = "Repair",
            ["Maint.Open"] = "Open Cheren",
            ["Maint.Uninstall"] = "Uninstall",
            ["Unknown"] = "unknown",

            ["Progress.Installing"] = "Installing Cheren's IDE",
            ["Progress.Updating"] = "Updating Cheren's IDE",
            ["Progress.Uninstalling"] = "Uninstalling Cheren's IDE",
            ["Step.SdkDownloading"] = "Downloading the .NET 8 SDK…",
            ["Step.SdkVerifying"] = "Checking Microsoft's signature…",
            ["Step.SdkInstalling"] = "Installing the .NET 8 SDK…",
            ["Step.SdkInstallingDetail"] = "Allow the Windows permission prompt; Microsoft's installer shows its own progress.",
            ["Step.Checking"] = "Checking for the latest version…",
            ["Step.Comparing"] = "Checking installed files…",
            ["Step.Downloading"] = "Downloading…",
            ["Step.WaitingApp"] = "Waiting for Cheren to close…",
            ["Step.Copying"] = "Copying files…",
            ["Step.Shortcuts"] = "Creating shortcuts…",
            ["Step.Finishing"] = "Finishing…",
            ["Step.Removing"] = "Removing files…",
            ["Step.UpToDate"] = "Already up to date.",
            ["Bytes"] = "{0} of {1}",
            ["Files"] = "{0}/{1} files",

            ["Done.Installed"] = "Cheren's IDE is ready",
            ["Done.InstalledText"] = "Cheren {0} was installed. New projects use the Nelian.Forms packages that come with it.",
            ["Done.Updated"] = "Cheren's IDE is up to date",
            ["Done.UpdatedText"] = "Cheren {0} is installed.",
            ["Done.Launch"] = "Start Cheren now",
            ["Done.Uninstalled"] = "Cheren's IDE was removed",
            ["Done.UninstalledText"] = "Your projects were not touched.",

            ["Uninstall.Title"] = "Uninstall Cheren's IDE?",
            ["Uninstall.Text"] = "Cheren, its shortcuts and this setup tool will be removed. Your projects stay where they are.",
            ["Uninstall.Data"] = "Also delete Cheren's settings (recent folders, layout)",
            ["Uninstall.DataNote"] = "Projects are not deleted either way.",
            ["Uninstall.Confirm"] = "Uninstall",

            ["Error.Title"] = "Something went wrong",
            ["Err.NoRelease"] = "No Cheren build has been published for this platform ({0}) yet.",
            ["Err.BadManifest"] = "The update information is invalid: {0}",
            ["Err.Hash"] = "The downloaded file \"{0}\" is damaged (checksum mismatch). Please try again.",
            ["Err.Running"] = "Cheren is still running. Close it and try again.",
            ["Err.NoAccess"] = "Setup cannot write to:\n{0}\n\nChoose another location or allow administrator access.",
            ["Err.Locked"] = "\"{0}\" is in use by another program. Close Cheren and try again.",
            ["Err.Network"] = "Could not download the update. Check your internet connection.\n\n{0}",
            ["Err.Canceled"] = "Canceled.",
            ["Err.NotEmpty"] = "The selected folder already contains other files. Choose an empty folder or a new one.",
            ["Err.SdkSignature"] = "The downloaded .NET installer is not signed by Microsoft. It was not run.",
            ["Err.SdkCanceled"] = "The .NET SDK was not installed (the permission prompt was declined).",
            ["Err.SdkFailed"] = "The .NET SDK installer failed ({0}). You can install it from dotnet.microsoft.com and try again.",
        };

        private static readonly Dictionary<string, string> Tr = new()
        {
            ["Title"] = "Cheren Kurulum",
            ["Welcome.Title"] = "Cheren's IDE'yi kur",
            ["Welcome.Subtitle"] = "Nelian.Forms masaüstü uygulamaları için görsel tasarımcı ve kod editörü.",
            ["Welcome.Version"] = "{0} sürümü kurulacak.",
            ["Welcome.VersionLoading"] = "Güncel sürüm kontrol ediliyor…",
            ["Welcome.VersionFailed"] = "Güncelleme sunucusuna ulaşılamadı.",
            ["Welcome.Location"] = "Kurulum konumu",
            ["Welcome.Browse"] = "Gözat…",
            ["Welcome.Desktop"] = "Masaüstüne kısayol oluştur",
            ["Welcome.StartMenu"] = "Başlat menüsüne ekle",
            ["Welcome.NoAdmin"] = "Cheren'in kendisi için yönetici izni gerekmez.",
            ["Welcome.PickFolder"] = "Cheren'in kurulacağı yeri seç",
            ["Sdk.Checking"] = ".NET SDK aranıyor…",
            ["Sdk.Ok"] = ".NET SDK bulundu ({0}).",
            ["Sdk.Missing"] = ".NET 8 SDK bulunamadı. Cheren uygulamalarını derleyip çalıştırmak için ona ihtiyaç duyar.",
            ["Sdk.NoRuntime"] = ".NET 8 çalışma zamanı bulunamadı (kurulu SDK'lar: {0}). Cheren ve oluşturduğu uygulamalar ona ihtiyaç duyar.",
            ["Sdk.Install"] = ".NET 8 SDK'yı kur (Microsoft, yaklaşık 220 MB; Windows yönetici izni ister)",
            ["Sdk.Skip"] = "O olmadan Cheren açılmaz. Sonra dotnet.microsoft.com'dan da kurabilirsin.",
            ["Install"] = "Kur",
            ["Cancel"] = "Vazgeç",
            ["Close"] = "Kapat",
            ["Finish"] = "Bitti",
            ["Retry"] = "Tekrar dene",
            ["RunAsAdmin"] = "Yönetici olarak dene",

            ["Maint.Title"] = "Cheren's IDE kurulu",
            ["Maint.Installed"] = "Kurulu sürüm: {0}",
            ["Maint.Latest"] = "Güncel sürüm: {0}",
            ["Maint.UpToDate"] = "En güncel sürümü kullanıyorsun.",
            ["Maint.UpdateAvailable"] = "Yeni bir güncelleme var.",
            ["Maint.Location"] = "Konum: {0}",
            ["Maint.Update"] = "Güncelle",
            ["Maint.Repair"] = "Onar",
            ["Maint.Open"] = "Cheren'i aç",
            ["Maint.Uninstall"] = "Kaldır",
            ["Unknown"] = "bilinmiyor",

            ["Progress.Installing"] = "Cheren's IDE kuruluyor",
            ["Progress.Updating"] = "Cheren's IDE güncelleniyor",
            ["Progress.Uninstalling"] = "Cheren's IDE kaldırılıyor",
            ["Step.SdkDownloading"] = ".NET 8 SDK indiriliyor…",
            ["Step.SdkVerifying"] = "Microsoft imzası kontrol ediliyor…",
            ["Step.SdkInstalling"] = ".NET 8 SDK kuruluyor…",
            ["Step.SdkInstallingDetail"] = "Windows izin penceresini onayla; Microsoft'un kurulumu kendi ilerlemesini gösterir.",
            ["Step.Checking"] = "Güncel sürüm kontrol ediliyor…",
            ["Step.Comparing"] = "Kurulu dosyalar kontrol ediliyor…",
            ["Step.Downloading"] = "İndiriliyor…",
            ["Step.WaitingApp"] = "Cheren'in kapanması bekleniyor…",
            ["Step.Copying"] = "Dosyalar kopyalanıyor…",
            ["Step.Shortcuts"] = "Kısayollar oluşturuluyor…",
            ["Step.Finishing"] = "Tamamlanıyor…",
            ["Step.Removing"] = "Dosyalar siliniyor…",
            ["Step.UpToDate"] = "Zaten güncel.",
            ["Bytes"] = "{0} / {1}",
            ["Files"] = "{0}/{1} dosya",

            ["Done.Installed"] = "Cheren's IDE hazır",
            ["Done.InstalledText"] = "Cheren {0} kuruldu. Yeni projeler onunla gelen Nelian.Forms paketlerini kullanır.",
            ["Done.Updated"] = "Cheren's IDE güncel",
            ["Done.UpdatedText"] = "Cheren {0} kurulu.",
            ["Done.Launch"] = "Cheren'i şimdi başlat",
            ["Done.Uninstalled"] = "Cheren's IDE kaldırıldı",
            ["Done.UninstalledText"] = "Projelerine dokunulmadı.",

            ["Uninstall.Title"] = "Cheren's IDE kaldırılsın mı?",
            ["Uninstall.Text"] = "Cheren, kısayolları ve bu kurulum aracı silinecek. Projelerin olduğu yerde kalır.",
            ["Uninstall.Data"] = "Cheren'in ayarlarını da sil (son klasörler, yerleşim)",
            ["Uninstall.DataNote"] = "Projeler her iki durumda da silinmez.",
            ["Uninstall.Confirm"] = "Kaldır",

            ["Error.Title"] = "Bir sorun oluştu",
            ["Err.NoRelease"] = "Bu platform ({0}) için henüz Cheren sürümü yayınlanmadı.",
            ["Err.BadManifest"] = "Güncelleme bilgisi geçersiz: {0}",
            ["Err.Hash"] = "İndirilen \"{0}\" dosyası bozuk (hash uyuşmuyor). Lütfen tekrar dene.",
            ["Err.Running"] = "Cheren hâlâ açık. Kapatıp tekrar dene.",
            ["Err.NoAccess"] = "Kurulum şu konuma yazamıyor:\n{0}\n\nBaşka bir konum seç ya da yönetici iznini onayla.",
            ["Err.Locked"] = "\"{0}\" başka bir program tarafından kullanılıyor. Cheren'i kapatıp tekrar dene.",
            ["Err.Network"] = "Güncelleme indirilemedi. İnternet bağlantını kontrol et.\n\n{0}",
            ["Err.Canceled"] = "İptal edildi.",
            ["Err.NotEmpty"] = "Seçilen klasörde başka dosyalar var. Boş ya da yeni bir klasör seç.",
            ["Err.SdkSignature"] = "İndirilen .NET kurulumu Microsoft imzalı değil. Çalıştırılmadı.",
            ["Err.SdkCanceled"] = ".NET SDK kurulmadı (izin penceresi reddedildi).",
            ["Err.SdkFailed"] = ".NET SDK kurulumu başarısız oldu ({0}). dotnet.microsoft.com'dan kurup tekrar deneyebilirsin.",
        };
    }
}
