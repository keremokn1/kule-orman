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
- **Karşılaştırma:** maketteki sabit eşik kuralı (≥ 35 °C veya nem < %25) ve rüzgâr sensörü eklenmiş bir model.
- Katsayılar JSON'a yazılır ve sitede tarayıcı içinde çalıştırılır. Simülatörde kaydırıcıları oynatınca model olasılığı canlı hesaplanır.

## Sonuçlar

6 Aralık 2026 itibarıyla. Model her çalıştırmada yeniden eğitilir, güncel rakamlar sitenin "Gerçek veri" bölümünde ve `web/public/data/summary.json` içinde.

Test dönemi: 1 Ocak 2025 – 6 Aralık 2026 (16.911 saat, model bu dönemi hiç görmedi). Bu dönemde saatlerin yalnızca **%1,8**'i yüksek riskli.

| Yöntem | Girdiler | AUC | Kesinlik | Duyarlılık | F1 |
|---|---|---:|---:|---:|---:|
| Maketin sabit kuralı | sıcaklık ≥ 35 °C veya nem < %25 | – | 0,20 | 0,45 | 0,28 |
| **Model (lojistik regresyon)** | sıcaklık, nem, saat, mevsim | **0,95** | **0,23** | **0,58** | **0,33** |
| Kontrol: rüzgâr da eklenirse (etiket sızıntısı) | + rüzgâr | 1,00 | 0,92 | 1,00 | 0,96 |

Nasıl okunmalı:
- Aynı sensörlerle model, maketin kuralından **F1'de %20 daha iyi** (0,28 → 0,33) ve yüksek riskli saatlerin daha büyük kısmını yakalıyor (duyarlılık 0,45 → 0,58).
- Kesinliğin düşük görünmesinin sebebi pozitif sınıfın çok seyrek olması (%1,8). AUC 0,95, modelin riskli ve risksiz saatleri sıralamada iyi ayırdığını gösteriyor.
- **"Rüzgâr da eklenirse" satırı bir sonuç değil, sızıntı kontrolü.** Hedef etiket (FFWI ≥ 30) zaten sıcaklık, nem ve rüzgârdan hesaplanıyor. Model üçünü birden görünce riski değil formülü öğreniyor (AUC 1,00). Bunu görünür kılmak için tabloda bilerek duruyor.
- Aynı sebeple asıl model de **yangını değil, yangın hava indeksini** tahmin ediyor: maketin iki sensörünün bu indeksi ne kadar yakalayabildiğini ölçüyor. Sonraki adım, etiketi gerçek yangın kayıtlarıyla (NASA FIRMS) değiştirmek.

## Simüle edilmiş sensör verisi ve "yavru" model (sentetik)

Maketin kendisi yalnızca birkaç dakikalık test verisi üretiyor. Bu yüzden maket bir yıl boyunca Manavgat'ta sahada duruyormuş gibi sensörleri **simüle edildi**. Bu veri **sentetiktir ve her yerde öyle etiketlenmiştir**:

- **Gerçek girdi:** yukarıdaki veri hattından saatlik sıcaklık, nem ve yangın hava indeksi.
- **Üstüne simüle edilenler (5 sn'de bir, 6,3 milyon satır, aylık Parquet):** 220 yangın başlangıcı (riskli saatlerde daha olası: duman üstel yükselir, sıcaklık artar, nem düşer, alev sensörü bir süre sonra görür), 777 yanlış alarm kaynağı (yemek dumanı, toz, egzoz), alev sensörüne güneş yansıması, sensör sıçramaları, DHT22 okuma hataları ve Wi-Fi kopmaları. Her olay etiketli. Aynı tohum → aynı veri (`pipeline/simulate.py`).
- **Gerçek hatla aynı mühendislik:** hatalı ölçümler nedeniyle karantinaya alınır (3.817 satır), özellikler SQL'de zaman tabanlı pencere fonksiyonlarıyla hesaplanır (`sql/sim/01_features.sql`).
- **Yavru model** (`pipeline/yavru.py`; duman seviyesi, dumanın artış hızı, sıcaklık artışı, nem düşüşü ve alev üzerinde lojistik regresyon) "şu an yangın başlıyor mu?" sorusunu cevaplar. 9 ayla eğitildi, hiç görmediği son 3 ayda **olay bazında** maketin sabit kuralıyla karşılaştırıldı:

| Son 91 gün (sentetik) | Yakalanan yangın | Ortanca fark etme süresi | %90 | Boşa alarm / ay |
|---|---:|---:|---:|---:|
| Maketin sabit kuralı | 46 / 46 | 58 sn | 98 sn | 7,9 |
| **Yavru model** | **46 / 46** | **15 sn** | **28 sn** | **7,6** |

Bu rakamlar gerçek dünyayı değil simülasyonu anlatır: model, simülatörün kurulduğu örüntüleri öğrenir (yangın dumanı, sıcaklığı ve nemi birlikte değiştirir; yemek dumanı yalnızca dumanı). Yöntemin uçtan uca çalıştığını gösterir; asıl sınav maketin kendi kayıtlı testleridir. Eğitilen ağırlıklar canlı sayfada (`/canli/`) tarayıcıda çalışır: yavru canlı ölçümleri yorumlar, oturumu özetler ve eğitimini anlatır.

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
firmware/        ESP32 referans kodu
```

## Sınırlamalar

- Veri bir hava istasyonundan değil, Open-Meteo'nun yeniden analiz (ERA5 tabanlı) ve tahmin modellerinden gelir. Bölgeyi ~10 km çözünürlükte temsil eder.
- FFWI yağışı ve uzun dönem kuraklığı hesaba katmaz. Yağmurdan hemen sonraki saatlerde riski olduğundan yüksek gösterebilir.
- Model gerçek yangın kayıtlarıyla değil, FFWI'dan türetilen "yüksek risk saati" etiketiyle eğitilir. Gerçek yangın kayıtları (ör. NASA FIRMS) bir sonraki adım olabilir.
- Sitedeki simülatör donanıma bağlı değildir. Maketin davranışını gösterir.

## Lisans

MIT
