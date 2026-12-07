#include "WiFi.h"
#include "WebServer.h"
#include "DHT.h"
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include "secrets.h"   // Wi-Fi ve ThingsBoard anahtarları: secrets.example.h'yi kopyalayın

// ================================================================
// BSM 313 NESNELERİN İNTERNETİ VE UYGULAMALARI - DÖNEM PROJESİ
// PROJE: SilvaGuard IoT - Akıllı Orman Yangını Erken Uyarı Sistemi
// ================================================================

// ================= PİN TANIMLARI =================
// 1. Kule Çıkışları
#define PIN_BUZZER    18
#define PIN_LED_GREEN 19
#define PIN_LED_BLUE  22
#define PIN_LED_RED   23

// 2. Duman Sensörleri (Analog - ADC1)
#define PIN_SMOKE_1   34  // Bölge 1 Duman
#define PIN_SMOKE_2   35  // Bölge 2 Duman

// 3. Alev Sensörleri (Analog - ADC1)
#define PIN_FLAME_1   32  // Sol Orman
#define PIN_FLAME_2   33  // Sağ Orman

// 4. Sıcaklık ve Nem
#define PIN_DHT       4
#define DHTTYPE       DHT22

DHT dht(PIN_DHT, DHTTYPE);
WebServer server(80);
WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);

// Wi-Fi Bilgileri (Telefonunuzun Mobil Erişim Noktası / Hotspot bilgileri)
// NOT: ESP32 yalnızca 2.4 GHz Wi-Fi ağlarını destekler!
const char* ssid     = WIFI_SSID_VALUE;   // secrets.h içinde (GitHub'a gitmez)
const char* password = WIFI_PASS_VALUE;   // secrets.h içinde (GitHub'a gitmez)

// ThingsBoard Cloud (Avrupa) MQTT Ayarları
const char* tbServer = "eu.thingsboard.cloud";
const int   tbPort   = 1883;
const char* tbToken  = TB_TOKEN_VALUE;    // ThingsBoard cihaz anahtarı, secrets.h içinde

// Global Durum Değişkenleri
bool sirenMuted = false;
unsigned long testAlarmUntil = 0;
unsigned long hwTestStart = 0;
bool hwTestRunning = false;
unsigned long lastSensorRead = 0;
unsigned long lastDhtRead = 0;
unsigned long lastSerialPrint = 0;
unsigned long lastMqttPublish = 0;
unsigned long lastMqttReconnect = 0;
bool dhtOk = false;
bool sirenActive = false;
bool wasInFire = false;

int valSmoke1 = 0;
int valSmoke2 = 0;
int valFlameL = 4095;
int valFlameR = 4095;
float valTemp = 0.0;
float valHum  = 0.0;

String fireStatus = "GUVENLI";
String fireSector = "YOK";
String lastPublishedStatus = "";
String lastPublishedSector = "";
bool lastPublishedMute = false;
int fireRiskScore = 0;

// ================= HTML DASHBOARD =================
const char INDEX_HTML[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>SilvaGuard IoT - Orman Yangını Komuta Merkezi</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; }
    body { background: #0f172a; color: #f8fafc; padding: 20px; }
    .header { text-align: center; margin-bottom: 25px; border-bottom: 2px solid #334155; padding-bottom: 15px; }
    .header h1 { color: #38bdf8; font-size: 26px; }
    .header p { color: #94a3b8; font-size: 14px; margin-top: 5px; }
    
    .status-card { text-align: center; padding: 20px; border-radius: 12px; margin-bottom: 20px; font-size: 22px; font-weight: bold; transition: all 0.3s; }
    .status-safe { background: #065f46; color: #34d399; border: 2px solid #10b981; }
    .status-warn { background: #1e3a8a; color: #60a5fa; border: 2px solid #3b82f6; }
    .status-fire { background: #7f1d1d; color: #f87171; border: 2px solid #ef4444; animation: blink 1s infinite; }
    @keyframes blink { 0%, 100% { opacity: 1; } 50% { opacity: 0.6; } }

    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 15px; margin-bottom: 20px; }
    .card { background: #1e293b; padding: 18px; border-radius: 10px; border: 1px solid #334155; }
    .card h3 { color: #94a3b8; font-size: 14px; text-transform: uppercase; margin-bottom: 12px; }
    .metric { font-size: 28px; font-weight: bold; color: #f1f5f9; }
    .unit { font-size: 16px; color: #64748b; }

    .radar-box { display: flex; justify-content: space-around; margin-top: 10px; }
    .sector { flex: 1; margin: 0 5px; padding: 15px 5px; text-align: center; border-radius: 8px; background: #334155; font-weight: bold; font-size: 14px; }
    .sector.active { background: #ef4444; color: white; animation: blink 0.7s infinite; }

    .bar-bg { background: #334155; height: 12px; border-radius: 6px; overflow: hidden; margin-top: 8px; }
    .bar-fill { height: 100%; width: 0%; transition: width 0.4s; }
    .bar-green { background: #10b981; }
    .bar-orange { background: #f59e0b; }
    .bar-red { background: #ef4444; }

    .actions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; }
    button { padding: 12px 20px; border: none; border-radius: 8px; font-weight: bold; cursor: pointer; font-size: 15px; transition: 0.2s; }
    .btn-mute { background: #eab308; color: #000; }
    .btn-test { background: #dc2626; color: #fff; }
    .btn-hw { background: #0284c7; color: #fff; }
    button:hover { opacity: 0.85; transform: scale(1.02); }
  </style>
</head>
<body>
  <div class="header">
    <h1>🌲 SilvaGuard IoT - Komuta Merkezi</h1>
    <p>Lokal Doğrulama Modu (Mobil Hotspot) | BSM 313</p>
  </div>

  <div id="statusBox" class="status-card status-safe">
    DURUM: GÜVENLİ (Her Şey Normal)
  </div>

  <div class="grid">
    <!-- Yangın Yön Radarı -->
    <div class="card" style="grid-column: 1 / -1;">
      <h3>🎯 Mekânsal Alev Algılama ve Yön Radarı (Düşük Değer = Alev)</h3>
      <div class="radar-box">
        <div id="secL" class="sector">SOL SEKTÖR (G32)<br><span id="valL">4095</span></div>
        <div id="secR" class="sector">SAĞ SEKTÖR (G33)<br><span id="valR">4095</span></div>
      </div>
    </div>

    <!-- İklim Verisi -->
    <div class="card">
      <h3>🌡️ Orman Mikrokliması (DHT22 - G4)</h3>
      <div>Sıcaklık: <span id="temp" class="metric">--</span> <span class="unit">°C</span></div>
      <div style="margin-top: 10px;">Bağıl Nem: <span id="hum" class="metric">--</span> <span class="unit">%</span></div>
      <div id="dhtState" style="margin-top: 8px; font-size: 13px; color: #94a3b8;">Durum: Bekleniyor...</div>
    </div>

    <!-- Duman 1 -->
    <div class="card">
      <h3>💨 Bölge 1 Duman / Gaz (G34)</h3>
      <div>Ham Değer: <span id="smoke1" class="metric">--</span> <span class="unit">/ 4095</span></div>
      <div class="bar-bg"><div id="barSmoke1" class="bar-fill bar-green"></div></div>
    </div>

    <!-- Duman 2 -->
    <div class="card">
      <h3>💨 Bölge 2 Duman / Gaz (G35)</h3>
      <div>Ham Değer: <span id="smoke2" class="metric">--</span> <span class="unit">/ 4095</span></div>
      <div class="bar-bg"><div id="barSmoke2" class="bar-fill bar-green"></div></div>
    </div>

    <!-- Yangın Riski Skoru -->
    <div class="card">
      <h3>📊 Yangın Risk İndeksi (FRI Skoru)</h3>
      <div>Skor: <span id="riskScore" class="metric">--</span> <span class="unit">/ 100</span></div>
      <div class="bar-bg"><div id="barRisk" class="bar-fill bar-green"></div></div>
    </div>
  </div>

  <div class="actions">
    <button id="muteBtn" class="btn-mute" onclick="toggleMute()">🔕 Sireni Sustur (Mute)</button>
    <button class="btn-test" onclick="fetch('/api/test', {method: 'POST'})">🔔 Kule Alarm Testi (2.5 sn)</button>
    <button class="btn-hw" onclick="fetch('/api/hwtest', {method: 'POST'})">💡 Tüm LED & Siren Testi</button>
  </div>

  <script>
    async function toggleMute() {
      await fetch('/api/mute', {method: 'POST'});
      updateData();
    }

    async function updateData() {
      try {
        const res = await fetch('/api/data');
        const d = await res.json();

        // Metrikler
        document.getElementById('temp').innerText = d.dht_ok ? d.temperature.toFixed(1) : '--';
        document.getElementById('hum').innerText = d.dht_ok ? d.humidity.toFixed(1) : '--';
        const dhtEl = document.getElementById('dhtState');
        dhtEl.innerText = d.dht_ok ? 'Durum: Okuma Başarılı' : 'Durum: DHT22 Okunamadı (Kabloyu kontrol edin)';
        dhtEl.style.color = d.dht_ok ? '#34d399' : '#f87171';

        document.getElementById('smoke1').innerText = d.smoke.zone1;
        document.getElementById('smoke2').innerText = d.smoke.zone2;
        document.getElementById('riskScore').innerText = d.risk_score;

        const muteBtn = document.getElementById('muteBtn');
        muteBtn.innerText = d.siren_muted ? '🔊 Siren Susturuldu (Aç)' : '🔕 Sireni Sustur (Mute)';

        // Barlar
        const setBar = (id, val, max) => {
          const el = document.getElementById(id);
          const pct = Math.min(100, Math.max(0, (val / max) * 100));
          el.style.width = pct + '%';
          el.className = 'bar-fill ' + (pct > 65 ? 'bar-red' : (pct > 35 ? 'bar-orange' : 'bar-green'));
        };
        setBar('barSmoke1', d.smoke.zone1, 4095);
        setBar('barSmoke2', d.smoke.zone2, 4095);
        setBar('barRisk', d.risk_score, 100);

        // Alev Değerleri ve Sektör
        document.getElementById('valL').innerText = d.flame.left;
        document.getElementById('valR').innerText = d.flame.right;

        document.getElementById('secL').className = 'sector ' + (d.flame.left < 2500 ? 'active' : '');
        document.getElementById('secR').className = 'sector ' + (d.flame.right < 2500 ? 'active' : '');

        // Durum Kutusu
        const box = document.getElementById('statusBox');
        if (d.status === 'YANGIN') {
          box.className = 'status-card status-fire';
          box.innerText = '⚠️ KRİTİK ALARM: YANGIN TESPİT EDİLDİ! (' + d.fire_sector + ' SEKTÖR)';
        } else if (d.status === 'YUKSEK_RISK') {
          box.className = 'status-card status-warn';
          box.innerText = '⚡ DİKKAT: YÜKSEK DUMAN / ISI ARTIŞI!';
        } else {
          box.className = 'status-card status-safe';
          box.innerText = '🟢 DURUM: GÜVENLİ (Orman Sakin)';
        }
      } catch (err) {
        console.error(err);
      }
    }
    setInterval(updateData, 800);
    updateData();
  </script>
</body>
</html>
)rawliteral";

// ================= API VE WEB HANDLERLARI =================
void handleRoot() {
  server.send(200, "text/html", INDEX_HTML);
}

void handleApiData() {
  String json = "{";
  json += "\"status\":\"" + fireStatus + "\",";
  json += "\"fire_sector\":\"" + fireSector + "\",";
  json += "\"risk_score\":" + String(fireRiskScore) + ",";
  json += "\"dht_ok\":" + String(dhtOk ? "true" : "false") + ",";
  json += "\"temperature\":" + String(valTemp, 1) + ",";
  json += "\"humidity\":" + String(valHum, 1) + ",";
  json += "\"smoke\":{\"zone1\":" + String(valSmoke1) + ",\"zone2\":" + String(valSmoke2) + "},";
  json += "\"flame\":{\"left\":" + String(valFlameL) + ",\"right\":" + String(valFlameR) + "},";
  json += "\"siren_muted\":" + String(sirenMuted ? "true" : "false");
  json += "}";
  server.send(200, "application/json", json);
}

void handleApiMute() {
  sirenMuted = !sirenMuted;
  if (sirenMuted) digitalWrite(PIN_BUZZER, LOW);
  server.send(200, "application/json", "{\"success\":true,\"siren_muted\":" + String(sirenMuted ? "true" : "false") + "}");
}

void handleApiTest() {
  testAlarmUntil = millis() + 2500;
  server.send(200, "application/json", "{\"success\":true,\"test_started\":true}");
}

void handleApiHwTest() {
  hwTestStart = millis();
  hwTestRunning = true;
  server.send(200, "application/json", "{\"success\":true,\"hw_test_started\":true}");
}

// ================= THINGSBOARD MQTT & RPC =================
void publishTelemetry() {
  if (!mqttClient.connected()) return;

  JsonDocument doc;
  doc["status"] = fireStatus;
  doc["fire_sector"] = fireSector;
  doc["risk_score"] = fireRiskScore;
  doc["dht_ok"] = dhtOk;
  if (dhtOk) {
    doc["temperature"] = round(valTemp * 10.0) / 10.0;
    doc["humidity"] = round(valHum * 10.0) / 10.0;
  }
  doc["smoke1"] = valSmoke1;
  doc["smoke2"] = valSmoke2;
  doc["flame_left"] = valFlameL;
  doc["flame_right"] = valFlameR;
  doc["flame_detected"] = (valFlameL < 2500 || valFlameR < 2500);
  doc["smoke_detected"] = (valSmoke1 > 1200 || valSmoke2 > 1200);
  doc["siren_muted"] = sirenMuted;
  doc["siren_active"] = sirenActive;

  char buffer[512];
  serializeJson(doc, buffer);

  if (mqttClient.publish("v1/devices/me/telemetry", buffer)) {
    lastPublishedStatus = fireStatus;
    lastPublishedSector = fireSector;
    lastPublishedMute = sirenMuted;
  } else {
    Serial.println("[MQTT] Telemetri gonderilemedi!");
  }
}

void sendRpcResponse(const String& requestId, const char* payload) {
  String responseTopic = "v1/devices/me/rpc/response/" + requestId;
  mqttClient.publish(responseTopic.c_str(), payload);
}

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  Serial.print("[MQTT RPC] Mesaj geldi [");
  Serial.print(topic);
  Serial.println("]");

  const char* rpcPrefix = "v1/devices/me/rpc/request/";
  size_t prefixLen = strlen(rpcPrefix);
  if (strncmp(topic, rpcPrefix, prefixLen) != 0) return;

  String requestId = String(topic + prefixLen);

  JsonDocument doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err) {
    Serial.print("[MQTT RPC] JSON hatasi: ");
    Serial.println(err.c_str());
    return;
  }

  const char* method = doc["method"] | "";
  JsonVariant params = doc["params"];
  Serial.printf("[MQTT RPC] Method: %s\n", method);

  if (strcmp(method, "setSirenMute") == 0) {
    sirenMuted = params.as<bool>();
    if (sirenMuted) {
      digitalWrite(PIN_BUZZER, LOW);
      sirenActive = false;
    }
    sendRpcResponse(requestId, sirenMuted ? "true" : "false");
    publishTelemetry();
  } else if (strcmp(method, "getSirenMute") == 0) {
    sendRpcResponse(requestId, sirenMuted ? "true" : "false");
  } else if (strcmp(method, "triggerAlarmTest") == 0) {
    testAlarmUntil = millis() + 2500;
    sendRpcResponse(requestId, "{\"ok\":true,\"action\":\"alarm_test\"}");
  } else if (strcmp(method, "triggerHwTest") == 0) {
    hwTestStart = millis();
    hwTestRunning = true;
    sendRpcResponse(requestId, "{\"ok\":true,\"action\":\"hw_test\"}");
  } else {
    sendRpcResponse(requestId, "{\"ok\":false,\"error\":\"unknown_method\"}");
  }
}

void reconnectMqtt() {
  if (WiFi.status() != WL_CONNECTED || mqttClient.connected()) return;
  unsigned long now = millis();
  if (now - lastMqttReconnect < 5000) return;
  lastMqttReconnect = now;

  Serial.print("[MQTT] ThingsBoard Cloud'a baglaniliyor...");
  if (mqttClient.connect("SilvaGuard-Kule-1", tbToken, NULL)) {
    Serial.println(" BAGLANDI!");
    mqttClient.subscribe("v1/devices/me/rpc/request/+");
    Serial.println("[MQTT] RPC dinlemesi aktif: v1/devices/me/rpc/request/+");
    publishTelemetry();
  } else {
    Serial.printf(" BASARISIZ (rc=%d), 5 sn sonra tekrar denenecek.\n", mqttClient.state());
  }
}

// ================= SETUP =================
void setup() {
  Serial.begin(115200);
  delay(1000);

  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_BLUE, OUTPUT);
  pinMode(PIN_LED_RED, OUTPUT);

  digitalWrite(PIN_BUZZER, LOW);
  digitalWrite(PIN_LED_GREEN, LOW);
  digitalWrite(PIN_LED_BLUE, LOW);
  digitalWrite(PIN_LED_RED, LOW);

  dht.begin();

  // Açılış Donanım Testi (Yeşil -> Mavi -> Kırmızı + Kısa Bip)
  digitalWrite(PIN_LED_GREEN, HIGH); digitalWrite(PIN_BUZZER, HIGH); delay(100); digitalWrite(PIN_BUZZER, LOW); delay(250); digitalWrite(PIN_LED_GREEN, LOW);
  digitalWrite(PIN_LED_BLUE, HIGH);  digitalWrite(PIN_BUZZER, HIGH); delay(100); digitalWrite(PIN_BUZZER, LOW); delay(250); digitalWrite(PIN_LED_BLUE, LOW);
  digitalWrite(PIN_LED_RED, HIGH);   digitalWrite(PIN_BUZZER, HIGH); delay(150); digitalWrite(PIN_BUZZER, LOW); delay(250); digitalWrite(PIN_LED_RED, LOW);

  Serial.println("\n>>> SilvaGuard IoT Sistem Baslatiliyor <<<");

  // Sadece Mobil Hotspot / Wi-Fi İstasyon Modu (STA)
  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);

  Serial.printf("Mobil Hotspot'a (%s) baglaniliyor", ssid);
  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
    attempts++;
    if (attempts % 20 == 0) {
      Serial.println("\n[UYARI] Henuz baglanamadi! Hotspot'un acik ve 2.4 GHz oldugundan, SSID/sifrenin dogru oldugundan emin olun.");
      WiFi.disconnect();
      WiFi.begin(ssid, password);
    }
  }

  Serial.println("\n====================================================");
  Serial.println("[Wi-Fi] Mobil Hotspot Baglantisi Basarili!");
  Serial.print("[WEB PANEL] Tarayicidan girin: http://");
  Serial.println(WiFi.localIP());
  Serial.println("====================================================");

  // Web Server Rotaları
  server.on("/", handleRoot);
  server.on("/api/data", HTTP_GET, handleApiData);
  server.on("/api/mute", HTTP_POST, handleApiMute);
  server.on("/api/test", HTTP_POST, handleApiTest);
  server.on("/api/hwtest", HTTP_POST, handleApiHwTest);
  server.begin();
  Serial.println("Web Sunucusu ve REST API Aktif!");

  // ThingsBoard Cloud MQTT Kurulumu
  mqttClient.setServer(tbServer, tbPort);
  mqttClient.setCallback(mqttCallback);
  mqttClient.setBufferSize(1024);
  reconnectMqtt();
}

// ================= LOOP =================
void loop() {
  server.handleClient();
  reconnectMqtt();
  mqttClient.loop();

  unsigned long now = millis();

  // Wi-Fi bağlantısı koparsa otomatik yeniden bağlan
  if (WiFi.status() != WL_CONNECTED) {
    static unsigned long lastReconnect = 0;
    if (now - lastReconnect > 5000) {
      lastReconnect = now;
      Serial.println("[Wi-Fi] Baglanti koptu, tekrar baglaniliyor...");
      WiFi.reconnect();
    }
  }

  // Sıralı Donanım Testi (Web'den tetiklendiğinde non-blocking çalışır)
  if (hwTestRunning) {
    unsigned long elapsed = now - hwTestStart;
    digitalWrite(PIN_LED_GREEN, elapsed < 700 ? HIGH : LOW);
    digitalWrite(PIN_LED_BLUE,  (elapsed >= 700 && elapsed < 1400) ? HIGH : LOW);
    digitalWrite(PIN_LED_RED,   (elapsed >= 1400 && elapsed < 2100) ? HIGH : LOW);
    digitalWrite(PIN_BUZZER,    (elapsed < 150 || (elapsed >= 700 && elapsed < 850) || (elapsed >= 1400 && elapsed < 1600)) ? HIGH : LOW);
    if (elapsed >= 2100) {
      hwTestRunning = false;
      digitalWrite(PIN_BUZZER, LOW);
    }
    return;
  }

  // DHT22 en az 2 saniyede bir okunmalı
  if (now - lastDhtRead >= 2000) {
    lastDhtRead = now;
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    if (!isnan(t) && !isnan(h)) {
      valTemp = t;
      valHum = h;
      dhtOk = true;
    } else {
      dhtOk = false;
    }
  }

  if (now - lastSensorRead >= 500) {
    lastSensorRead = now;

    // Analog Sensörleri Oku
    valSmoke1 = analogRead(PIN_SMOKE_1);
    valSmoke2 = analogRead(PIN_SMOKE_2);
    valFlameL = analogRead(PIN_FLAME_1);
    valFlameR = analogRead(PIN_FLAME_2);

    // Karar Mekanizması & Sektör Belirleme
    bool alevVar = (valFlameL < 2500) || (valFlameR < 2500);
    bool dumanVar = (valSmoke1 > 1200) || (valSmoke2 > 1200);
    bool alarmTestAktif = (now < testAlarmUntil);

    // En yakın/şiddetli alev yönü (eşitlik durumunda da doğru çalışır)
    if (alevVar) {
      fireSector = (valFlameL <= valFlameR) ? "SOL" : "SAG";
    } else {
      fireSector = alarmTestAktif ? "TEST" : "YOK";
    }

    // Yangın Riski Skoru (0 - 100)
    int smokeScore = map(constrain(max(valSmoke1, valSmoke2), 300, 3500), 300, 3500, 0, 100);
    int dryScore = dhtOk ? map(constrain((int)valHum, 15, 80), 80, 15, 0, 100) : 0;
    int tempScore = dhtOk ? map(constrain((int)valTemp, 20, 50), 20, 50, 0, 100) : 0;
    fireRiskScore = (int)(smokeScore * 0.4 + dryScore * 0.3 + tempScore * 0.3);
    if (alevVar) fireRiskScore = 95;

    // Durum ve Kule Aktüatör Yönetimi
    if (alevVar || alarmTestAktif) {
      if (alevVar) wasInFire = true;
      fireStatus = "YANGIN";
      digitalWrite(PIN_LED_GREEN, LOW);
      digitalWrite(PIN_LED_BLUE, LOW);
      digitalWrite(PIN_LED_RED, HIGH);
      sirenActive = (!sirenMuted || alarmTestAktif);
      digitalWrite(PIN_BUZZER, sirenActive ? HIGH : LOW);
    } else if (dumanVar || (dhtOk && valTemp > 40.0) || fireRiskScore > 50) {
      if (wasInFire) {
        sirenMuted = false;
        wasInFire = false;
      }
      fireStatus = "YUKSEK_RISK";
      digitalWrite(PIN_LED_RED, LOW);
      digitalWrite(PIN_LED_GREEN, LOW);
      digitalWrite(PIN_LED_BLUE, HIGH);
      digitalWrite(PIN_BUZZER, LOW);
      sirenActive = false;
    } else {
      if (wasInFire) {
        sirenMuted = false;
        wasInFire = false;
      }
      fireStatus = "GUVENLI";
      digitalWrite(PIN_LED_RED, LOW);
      digitalWrite(PIN_LED_BLUE, LOW);
      digitalWrite(PIN_LED_GREEN, HIGH);
      digitalWrite(PIN_BUZZER, LOW);
      sirenActive = false;
    }

    // Durum değiştiyse ThingsBoard'a anında gönder
    if (fireStatus != lastPublishedStatus || fireSector != lastPublishedSector || sirenMuted != lastPublishedMute) {
      lastMqttPublish = now;
      publishTelemetry();
    }
  }

  // ThingsBoard'a düzenli telemetri gönderimi (2 saniyede bir)
  if (now - lastMqttPublish >= 2000) {
    lastMqttPublish = now;
    publishTelemetry();
  }

  // Seri Monitörde her 2 saniyede özet göster
  if (now - lastSerialPrint >= 2000) {
    lastSerialPrint = now;
    Serial.printf("[IP: %s | TB:%s] Durum: %s | Duman1:%d Duman2:%d | Alev(Sol/Sag): %d/%d | DHT:%s (%.1fC, %.1f%%) | Risk:%d\n",
      WiFi.localIP().toString().c_str(),
      mqttClient.connected() ? "OK" : "YOK",
      fireStatus.c_str(),
      valSmoke1, valSmoke2,
      valFlameL, valFlameR,
      dhtOk ? "OK" : "HATA", valTemp, valHum,
      fireRiskScore
    );
  }
}