# Güvenlik

## Açık bildirme
Bir güvenlik açığı bulursan lütfen herkese açık bir issue açma. Depo sahibine GitHub üzerinden
**Security → Report a vulnerability** ile özel olarak bildir.

## Alınan önlemler
- **Statik site:** sunucu, veritabanı, kullanıcı hesabı veya form gönderimi yok; saldırı yüzeyi küçük.
- **İçerik Güvenlik Politikası (CSP):** sayfa yalnızca kendi dosyalarını yükleyebilir; dışarıya veri gönderemez.
- **Yazı tipleri siteyle birlikte sunulur:** üçüncü taraf sunuculara istek gitmez (ziyaretçi gizliliği).
- **XSS'e karşı:** dış veriden gelen her metin HTML'e girmeden kaçışlanır; kullanıcının yazdığı metin yalnızca `textContent` ile gösterilir.
- **Veri doğrulama:** API'den gelen dosyanın yapısı kontrol edilir, sayı olması gereken değerler sayıya zorlanır; hatalı satırlar karantinaya alınır.
- **Tedarik zinciri:** Python paketleri sabit sürümde; GitHub Actions adımları commit hash'ine sabitli; her çalıştırmada `pip-audit` ve `npm audit`; Dependabot haftalık güncelleme önerir; CodeQL kodu tarar.
- **En az yetki:** workflow varsayılan olarak salt okunur; yazma yetkisi yalnızca gereken işte.
- **Gizli bilgiler:** depoda şifre veya anahtar yok. ESP32 Wi-Fi bilgileri `firmware/kule_esp32/secrets.h` dosyasında durur ve bu dosya `.gitignore` ile depoya girmez.

## Depo ayarlarında açılması önerilenler
- Settings → Code security: **Secret scanning** ve **Push protection**, **Dependabot alerts**
- Settings → Branches: `main` için **branch protection** (zorla push kapalı, CI'ın geçmesi şart)
- Hesabında **iki adımlı doğrulama (2FA)**
