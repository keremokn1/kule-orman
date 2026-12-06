# Güvenlik

## Açık bildirme
Bir güvenlik açığı bulursan lütfen herkese açık bir issue açma. Depo sahibine GitHub üzerinden
**Security → Report a vulnerability** ile özel olarak bildir.

## Alınan önlemler
- **Statik site:** sunucu, veritabanı, kullanıcı hesabı veya form gönderimi yok; saldırı yüzeyi küçük.
- **İçerik Güvenlik Politikası (CSP):** sayfa yalnızca kendi dosyalarını yükleyebilir; dışarıya veri gönderemez.
- **Yazı tipleri siteyle birlikte sunulur:** üçüncü taraf sunuculara istek gitmez (ziyaretçi gizliliği).
- **XSS'e karşı:** dış veriden gelen her metin HTML'e girmeden kaçışlanır; kullanıcının yazdığı metin yalnızca `textContent` ile gösterilir.
- **Veri doğrulama:** API yanıtı en fazla 10 MB okunur, fazlası reddedilir; gelen dosyanın yapısı kontrol edilir, sayı olması gereken değerler sayıya zorlanır; hatalı satırlar karantinaya alınır.
- **Tedarik zinciri:** Python paketleri alt bağımlılıklarıyla birlikte sürüm ve hash ile kilitli (`requirements.in` → `requirements.txt`, `pip install --require-hashes`); GitHub Actions adımları commit hash'ine sabitli; her çalıştırmada `pip-audit` ve `npm audit`; Dependabot haftalık güncelleme önerir; CodeQL kodu tarar.
- **En az yetki:** veriyi işleyen ve üçüncü taraf paketleri çalıştıran iş salt okunurdur, GitHub token'ı diske yazılmaz. Depoya yazma yetkisi yalnızca hiçbir paket kurmayan "veriyi kaydet" işindedir. Bu iş gelen her dosyayı yol, boyut ve JSON yapısı açısından doğrular; beklenmeyen tek bir dosya bile varsa hiçbir şey kaydetmeden durur.
- **Gizli bilgiler:** depoda şifre veya anahtar yok. ESP32 Wi-Fi bilgileri `firmware/kule_esp32/secrets.h` dosyasında durur ve bu dosya `.gitignore` ile depoya girmez.

## Depo ayarlarında açılması önerilenler
- Settings → Code security: **Secret scanning** ve **Push protection**, **Dependabot alerts**
- Settings → Branches: `main` için **branch protection** (zorla push kapalı, CI'ın geçmesi şart)
- Hesabında **iki adımlı doğrulama (2FA)**
