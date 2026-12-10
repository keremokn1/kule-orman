# K.U.L.E. · Orman Yangını Erken Uyarı ve Veri Hattı

[English](README.md) · **Türkçe**

ESP32 tabanlı bir orman yangını erken uyarı maketi ile, aynı mantığı **gerçek veriye** taşıyan uçtan uca bir veri projesi.

- **Maket:** DHT22 (sıcaklık, nem), MQ-2 (duman) ve IR alev sensörünü okuyan, 2 saniyelik döngüde yeşil / sarı / kırmızı uyarı veren ESP32 devresi.
- **Veri hattı:** Manavgat'ın (Antalya) saatlik hava verisini her gün otomatik toplayan, doğrulayan, SQL ile yangın hava indeksi hesaplayan ve bir makine öğrenmesi modelini yeniden eğiten pipeline.
- **Site:** Kaydırdıkça maketin içinde yolculuk yapılan, verileri ve model sonuçlarını canlı gösteren, soruları yanıtlayan "Bilge" asistanlı tek sayfa.

**Canlı site → [keremokn1.github.io/kule-orman](https://keremokn1.github.io/kule-orman/)** · Okul projesi, Sakarya Üniversitesi, Aralık 2026

<p align="center">
  <a href="https://keremokn1.github.io/kule-orman/"><img src="media/demo.gif" alt="Sitede kaydırdıkça maketin içinde ilerleyen yolculuk: orman girişi, sensör sahası, nehir, mağaradaki ESP32, simülatör ve testler" width="560"></a>
</p>

## Donanım

<p>
  <img src="hardware/foto/maket-kablolama.jpg" alt="Maketin altındaki ESP32 ve sensör kabloları" height="400">
  <img src="hardware/foto/kablo-etiketleri.jpg" alt="Kabloların üzerindeki etiketler: Alev, Duman, Nem, Yeşil, Mavi" height="400">
</p>

Bağlantı şeması, malzeme listesi ve maliyet, test kayıtları ve kalibrasyon notları: **[hardware/README.md](hardware/README.md)**.

- **ESP32** · **DHT22** (sıcaklık, nem) · **2 × MQ-2** (bölge 1 ve 2 duman, ham ADC 0–4095) · **2 × kızılötesi alev sensörü** (sol, sağ; ham değer 2500'ün altı = alev) · yeşil, mavi, kırmızı LED · buzzer (siren).
- Sensörler 0,5 sn'de bir okunur; karar maketin kendisinde verilir: **YANGIN** (alev), **YÜKSEK RİSK** (duman > 1200, sıcaklık > 40 °C ya da risk skoru > 50), **GÜVENLİ**. Kod: `firmware/kule_esp32/kule_esp32.ino` (Wi-Fi şifresi ve cihaz anahtarı `secrets.h`'de, GitHub'a gitmez).
- Ölçümler 2 sn'de bir **MQTT** ile **ThingsBoard**'a gider. Site ThingsBoard'dan herkese açık, **yalnızca okuma** izniyle okur: canlı panel (`/canli/`) son değerleri ve **gerçek geçmiş grafikleri** gösterir, CSV indirilebilir. Siteden makete hiçbir komut gönderilmez.
- Sitede üç tür içerik ayrı tutulur: **gerçek sensör verisi** (canlı panel, test kayıtları), **gerçek hava verisi** (veri hattı, Open-Meteo) ve **örnek simülasyon / konsept** (`/simulasyon/` sayfası ve yavru model). Her biri sayfada etiketlidir.

## Mimari

```mermaid
flowchart LR
    A[Open-Meteo API<br/>saatlik hava verisi] -->|1 · Toplama| B[(data/raw<br/>ay ay ham JSON)]
    B -->|2 · Doğrulama| C{Kurallar}
    C -->|temiz| D[(DuckDB<br/>staging)]
    C -->|bozuk| Q[(quality.quarantine<br/>nedeniyle)]
    D -->|4 · SQL| E[(core.hourly_risk<br/>Fosberg FFWI)]
    E --> F[(mart.daily_risk<br/>mart.month_hour)]
    E -->|5 · Model| M[Lojistik regresyon]
    F & M -->|6 · Dışa aktarma| S[summary.json]
    S --> W[Site + Bilge]
    G[GitHub Actions<br/>günde 4 kez] -.çalıştırır.-> A
```

| Adım | Dosya | Ne yapar |
|---|---|---|
| 1 · Toplama | `pipeline/ingest.py` | Open-Meteo'dan veriyi ay ay çeker, **hiç değiştirmeden** `data/raw/` altına yazar. Limit/hata olursa bekleyip tekrar dener. |
| 2 · Doğrulama | `pipeline/validate.py` | Eksik değer, fiziksel aralık dışı değer ve tekrar eden saatleri bulur. Bozuk satırı silmez, **nedenini yazarak karantinaya alır.** Gerçek veride karantina şu an boş, çünkü Open-Meteo'nun ERA5 verisi temiz geliyor; kurallar `tests/test_validate.py`'de sentetik bozuk veriyle doğrulanıyor. |
| 3 · Yükleme | `pipeline/load.py` | Temiz ve karantina tablolarını DuckDB veri ambarına yükler. Ambar her çalıştırmada sıfırdan kurulur, yani **idempotent**tir. |
| 4 · Dönüştürme | `sql/*.sql` | Saatlik seri → Fosberg Yangın Hava İndeksi → günlük özet → ay × saat örüntüleri. İş mantığı SQL'dedir. |
| 5 · Model | `pipeline/model.py` | DHT22'nin ölçebildiği sıcaklık ve nemle, saat ve mevsimi de kullanarak yüksek riskli saatleri tahmin eden lojistik regresyon. |
| 6 · Dışa aktarma | `pipeline/export.py` | Sitenin okuduğu küçük özet: `web/public/data/summary.json`. |

## Risk nasıl hesaplanıyor?

**Fosberg Yangın Hava İndeksi (FFWI)**, ABD Orman Servisi'nin kullandığı, saatlik sıcaklık, bağıl nem ve rüzgârdan hesaplanan 0–100 arası bir indekstir (Fosberg, 1978). Önce ölü yanıcı maddenin denge nem içeriği bulunur, sonra bu nemin yanmayı ne kadar sönümlediği rüzgârla birleştirilir. Formül hem SQL'de (`sql/02_core_hourly_risk.sql`) hem bağımsız olarak Python'da (`pipeline/risk.py`) yazılıdır. Testler ikisinin aynı sonucu verdiğini doğrular.

Risk bantları (Düşük < 15 ≤ Orta < 30 ≤ Yüksek < 50 ≤ Çok yüksek) bu projede okunabilirlik için seçilmiştir, resmî bir sınıflama değildir.

## Model: maketin sensörleri riski tahmin edebilir mi?

Maketteki DHT22 yalnızca sıcaklık ve nem ölçer, rüzgâr ölçmez. Model şu soruyu cevaplar: *Bu iki değer, günün saati ve mevsimle birlikte, gerçek yangın hava riskini ne kadar tahmin edebilir?*

- **Hedef:** o saatin FFWI değeri ≥ 30 mu?
- **Değerlendirme:** zamana göre bölünür. 2019–2024 ile eğitilir, 2025'ten bugüne hiç görmediği verilerle test edilir.
- **Karşılaştırma:** maketin kodundaki kuralın hava kısmı (sıcaklık > 40 °C ya da risk skoru > 50; duman temiz havada sayılır) ve rüzgâr sensörü eklenmiş bir model.
- Katsayılar JSON'a yazılır ve sitede tarayıcı içinde çalıştırılır. Simülatörde kaydırıcıları oynatınca model olasılığı canlı hesaplanır.

## Sonuçlar

7 Aralık 2026 itibarıyla. Model her çalıştırmada yeniden eğitilir, güncel rakamlar sitenin "Gerçek veri" bölümünde ve `web/public/data/summary.json` içinde.

Test dönemi: 1 Ocak 2025 – 7 Aralık 2026 (16.942 saat, model bu dönemi hiç görmedi). Bu dönemde saatlerin yalnızca **%1,8**'i yüksek riskli.

| Yöntem | Girdiler | AUC | Kesinlik | Duyarlılık | F1 |
|---|---|---:|---:|---:|---:|
| Maketin kuralı (hava kısmı) | sıcaklık > 40 °C ya da risk skoru > 50 | – | 0,32 | 0,03 | 0,06 |
| **Model (lojistik regresyon)** | sıcaklık, nem, saat, mevsim | **0,95** | **0,23** | **0,58** | **0,33** |
| Kontrol: rüzgâr da eklenirse (etiket sızıntısı) | + rüzgâr | 1,00 | 0,92 | 1,00 | 0,96 |

Nasıl okunmalı:
- Maketin kuralı yangını **algılamak** için kurulmuş (alev, duman); hava riskini işaretlemek için değil. O yüzden yüksek riskli saatlerin yalnızca %3'ünü işaretliyor. Aynı iki sensörle (sıcaklık, nem) saat ve mevsimi de kullanan model %58'ini yakalıyor. Bu, maketin alarmının yerine değil yanına eklenebilecek bir "bugün hava ne kadar riskli" göstergesi.
- Kesinliğin düşük görünmesinin sebebi pozitif sınıfın çok seyrek olması (%1,8). AUC 0,95, modelin riskli ve risksiz saatleri sıralamada iyi ayırdığını gösteriyor.
- **"Rüzgâr da eklenirse" satırı bir sonuç değil, sızıntı kontrolü.** Hedef etiket (FFWI ≥ 30) zaten sıcaklık, nem ve rüzgârdan hesaplanıyor. Model üçünü birden görünce riski değil formülü öğreniyor (AUC 1,00). Bunu görünür kılmak için tabloda bilerek duruyor.
- Aynı sebeple asıl model de **yangını değil, yangın hava indeksini** tahmin ediyor: maketin iki sensörünün bu indeksi ne kadar yakalayabildiğini ölçüyor. Sonraki adım, etiketi gerçek yangın kayıtlarıyla (NASA FIRMS) değiştirmek.

## Örnek simülasyon / konsept: sentetik sensör verisi ve "yavru" model

> **Bu bölümdeki veri gerçek ölçüm değildir.** Sitede de her yerde "ÖRNEK SİMÜLASYON / KONSEPT" diye etiketlidir. Gerçek ölçümler ThingsBoard'dadır ve canlı sayfada (`/canli/`) grafik olarak gösterilir.

Maketin gerçek kayıtları birkaç test oturumundan ibaret (4 oturum, 1.463 ölçüm). Büyük veri yöntemlerini denemek için maketin bir yıl Manavgat'ta sahada durduğu **simüle edildi**:

- **Gerçek girdiler:** yukarıdaki veri hattından saatlik sıcaklık, nem ve yangın hava indeksi; sensör ölçekleri de gerçek maketten (MQ-2 ham değeri temiz havada ~200–600, alev sensörü alev yokken 4095).
- **Simüle edilenler (5 sn'de bir, 6.300.460 satır, aylık Parquet):** 220 yangın başlangıcı, 705 yanlış alarm kaynağı (yemek dumanı, toz, egzoz), 2.206 nem dalgalanması, güneş yansıması, sensör sıçramaları, DHT22 hataları ve Wi-Fi kopmaları. Her satıra maketin kodundaki karar kuralı uygulanır (`status`, `risk_score`). Aynı tohum → aynı veri (`pipeline/simulate.py`).
- **Gerçek hatla aynı mühendislik:** hatalı ölçümler nedeniyle karantinaya alınır (3.966 satır), özellikler SQL'de zaman tabanlı pencere fonksiyonlarıyla hesaplanır (`sql/sim/01_features.sql`).
- **Yavru model** (`pipeline/yavru.py`): dumanın kendi tabanına göre yüksekliği ve kalıcılığı, artış hızı, sıcaklık artışı, nem düşüşü ve alev üzerinde lojistik regresyon. **Alarm vermez, alarmı maket verir** (alev sensörü 0,5 sn'de bir okunur). Yavru canlı sayfada gördüğü örüntüyü yorumlar.

Simülasyonun hiç görmediği son 91 gününde 45 simüle yangının 45 tanesini fark etti, yangın yokken 0 kez "yangın" dedi. Bu sayılar yalnızca simülasyonun kendi varsayımlarını ölçer; maketle hız karşılaştırması **yapılmaz**.

**Gerçek veride sınav:** canlı sayfadaki "Eğitimimi ve gerçek veride sınavımı anlat" düğmesi, yavruyu ThingsBoard'daki bütün gerçek kayıtların üzerinden tarayıcıda geçirir ve maketin kendi kararıyla karşılaştırır. 7 Aralık itibarıyla: maket 24 kez alev gördü ve YANGIN dedi; bu kısa alev testlerinde kalıcı duman ve ısınma olmadığı için yavru hiçbirinde "yangın başlangıcı" demedi, maketin GÜVENLİ dediği anlarda da boşa "yangın" demedi. İlk sürüm gerçek veride nem dalgalanmalarında boşa alarm veriyordu; simülasyona gerçek maketteki gibi nem dalgalanmaları eklenip yeniden eğitildi. Gerçek veri simülasyonun eksiğini böyle gösterdi.

## Çalıştırma

```bash
# Veri hattı (Python 3.13)
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt   # tüm paketler hash ile kilitli (requirements.in'den üretilir)
python -m pytest -q            # testler (sentetik veriyle, internet gerekmez)
python -m pipeline.run         # veriyi indir ve işle
python -m pipeline.run --offline   # indirme yapmadan, diskteki ham veriyle
python -m pipeline.simulate        # sentetik maket sensörleri, 1 yıl (önce veri ambarı gerekir)
python -m pipeline.yavru           # yavru modeli eğit ve değerlendir → web/public/data/yavru.json

# Site (Node 20+)
cd web
npm ci
npm run dev                    # http://localhost:5173
```

## GitHub'da otomatik çalıştırma

`.github/workflows/pipeline.yml` günde dört kez (ve her push'ta) 18 testi çalıştırır, veri hattını işletir, yeni veriyi doğrulayıp depoya kaydeder ve siteyi GitHub Pages'e yayınlar. İşler yetkiye göre ayrılmıştır: paketleri çalıştıran iş salt okunur, depoya yalnızca paket kurmayan kaydetme işi yazar (bkz. `SECURITY.md`).

İlk kurulumda bir kez: **Settings → Pages → Source: GitHub Actions** seçin. Sonra **Actions → Veri hattı ve site → Run workflow** ile ilk çalıştırmayı başlatın. İlk çalıştırma 2019'dan bugüne tüm geçmişi indirir (birkaç dakika sürer).

## Klasörler

```
pipeline/        veri hattının Python adımları (1-6)
sql/             dönüşümler: çekirdek tablolar ve analiz tabloları
tests/           pytest testleri + sentetik test verisi üretici
data/raw/        ham veri (ay ay JSON, depoda saklanır)
web/             site (Vite): maket yolculuğu, simülatör, veri bölümü, Bilge
firmware/        maketin gerçek ESP32 kodu (sırlar secrets.h içinde)
hardware/        bağlantı şeması, malzeme listesi, test kayıtları, fotoğraflar
```

## Sınırlamalar

- Veri bir hava istasyonundan değil, Open-Meteo'nun yeniden analiz (ERA5 tabanlı) ve tahmin modellerinden gelir. Bölgeyi ~10 km çözünürlükte temsil eder.
- FFWI yağışı ve uzun dönem kuraklığı hesaba katmaz. Yağmurdan hemen sonraki saatlerde riski olduğundan yüksek gösterebilir.
- Model gerçek yangın kayıtlarıyla değil, FFWI'dan türetilen "yüksek risk saati" etiketiyle eğitilir. Gerçek yangın kayıtları (ör. NASA FIRMS) bir sonraki adım olabilir.
- Sitedeki simülatör donanıma bağlı değildir. Maketin davranışını gösterir.

## Lisans

MIT
