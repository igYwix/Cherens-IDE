using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Media;
using Avalonia.Styling;
using Avalonia.Themes.Fluent;
using Cheren.Setup.UI;

namespace Cheren.Setup
{
    public sealed class App : Application
    {
        public override void Initialize()
        {
            Name = "Cheren Setup";
            RequestedThemeVariant = ThemeVariant.Default; // follow the system light/dark setting
            Styles.Add(new FluentTheme());

            var light = new ResourceDictionary
            {
                ["SecondaryText"] = new SolidColorBrush(Color.Parse("#99000000")),
                ["FooterBrush"] = new SolidColorBrush(Color.Parse("#0A000000")),
                ["FooterLine"] = new SolidColorBrush(Color.Parse("#14000000")),
                ["CardBrush"] = new SolidColorBrush(Color.Parse("#B3FFFFFF")),
                ["CardLine"] = new SolidColorBrush(Color.Parse("#0F000000")),
                ["DangerBrush"] = new SolidColorBrush(Color.Parse("#C42B1C")),
                ["WarningText"] = new SolidColorBrush(Color.Parse("#9D5D00")),
                ["SuccessBrush"] = new SolidColorBrush(Color.Parse("#0F7B0F")),
                ["SolidBackground"] = new SolidColorBrush(Color.Parse("#F3F3F3")),
            };
            var dark = new ResourceDictionary
            {
                ["SecondaryText"] = new SolidColorBrush(Color.Parse("#C5FFFFFF")),
                ["FooterBrush"] = new SolidColorBrush(Color.Parse("#26000000")),
                ["FooterLine"] = new SolidColorBrush(Color.Parse("#19FFFFFF")),
                ["CardBrush"] = new SolidColorBrush(Color.Parse("#0DFFFFFF")),
                ["CardLine"] = new SolidColorBrush(Color.Parse("#19FFFFFF")),
                ["DangerBrush"] = new SolidColorBrush(Color.Parse("#E5484D")),
                ["WarningText"] = new SolidColorBrush(Color.Parse("#FCE100")),
                ["SuccessBrush"] = new SolidColorBrush(Color.Parse("#6CCB5F")),
                ["SolidBackground"] = new SolidColorBrush(Color.Parse("#202020")),
            };

            var res = new ResourceDictionary();
            res.ThemeDictionaries[ThemeVariant.Light] = light;
            res.ThemeDictionaries[ThemeVariant.Dark] = dark;
            Resources.MergedDictionaries.Add(res);
        }

        public override void OnFrameworkInitializationCompleted()
        {
            if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
            {
                desktop.ShutdownMode = ShutdownMode.OnMainWindowClose;
                desktop.MainWindow = new MainWindow(Program.Options);
            }
            base.OnFrameworkInitializationCompleted();
        }
    }
}
