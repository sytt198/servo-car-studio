#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "sdkconfig.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "freertos/semphr.h"
#include "driver/gpio.h"
#include "driver/ledc.h"
#include "esp_event.h"
#include "esp_http_server.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "nvs.h"
#include "nvs_flash.h"
#include "cJSON.h"
#include "car_logic.h"

#define AP_SSID "MakerCar-C6"
#define AP_PASSWORD CONFIG_MAKER_CAR_AP_PASSWORD
static const char *TAG = "maker_car";
static SemaphoreHandle_t lock;
static car_config_t config;
static bool armed;
static int left_speed, right_speed;
static int64_t last_command;
extern const char index_start[] asm("_binary_index_html_start");
extern const char index_end[] asm("_binary_index_html_end");

// All PWM calls and shared state access are serialized with lock.
static void output_locked(int left, int right) {
    const int lp = car_pulse(config.left_neutral, config.left_invert, config.max_delta, left);
    const int rp = car_pulse(config.right_neutral, config.right_invert, config.max_delta, right);
    ESP_ERROR_CHECK(ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, car_duty(lp)));
    ESP_ERROR_CHECK(ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0));
    ESP_ERROR_CHECK(ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_1, car_duty(rp)));
    ESP_ERROR_CHECK(ledc_update_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_1));
    left_speed = left;
    right_speed = right;
}
static void stop_locked(void) {
    armed = false;
    output_locked(0, 0);
}
static void emergency_stop(void) {
    xSemaphoreTake(lock, portMAX_DELAY);
    stop_locked();
    xSemaphoreGive(lock);
}
static void watchdog_task(void *arg) {
    (void)arg;
    for (;;) {
        xSemaphoreTake(lock, portMAX_DELAY);
        if (car_expired(armed && (left_speed || right_speed), esp_timer_get_time(), last_command)) {
            stop_locked();
            ESP_LOGW(TAG, "Control timeout: STOP, disarmed");
        }
        xSemaphoreGive(lock);
        vTaskDelay(pdMS_TO_TICKS(20));
    }
}
static void load_config(void) {
    config = car_defaults();
    nvs_handle_t nvs;
    if (nvs_open("servo_car", NVS_READONLY, &nvs) != ESP_OK) return;
    car_config_t saved;
    size_t size = sizeof(saved);
    if (nvs_get_blob(nvs, "cal_v1", &saved, &size) == ESP_OK &&
        size == sizeof(saved) && car_valid_config(&saved)) config = saved;
    nvs_close(nvs);
}
static esp_err_t persist_config(const car_config_t *next) {
    nvs_handle_t nvs;
    esp_err_t err = nvs_open("servo_car", NVS_READWRITE, &nvs);
    if (err != ESP_OK) return err;
    err = nvs_set_blob(nvs, "cal_v1", next, sizeof(*next));
    if (err == ESP_OK) err = nvs_commit(nvs);
    nvs_close(nvs);
    return err;
}
static esp_err_t send_status(httpd_req_t *req) {
    char body[384];
    xSemaphoreTake(lock, portMAX_DELAY);
    snprintf(body, sizeof(body),
        "{\"left_gpio\":%d,\"right_gpio\":%d,\"left_neutral\":%ld,\"right_neutral\":%ld,"
        "\"left_invert\":%s,\"right_invert\":%s,\"max_delta\":%ld,"
        "\"left_speed\":%d,\"right_speed\":%d,\"armed\":%s,\"timeout_ms\":600}",
        CAR_LEFT_GPIO, CAR_RIGHT_GPIO, (long)config.left_neutral, (long)config.right_neutral,
        config.left_invert ? "true" : "false", config.right_invert ? "true" : "false",
        (long)config.max_delta, left_speed, right_speed, armed ? "true" : "false");
    xSemaphoreGive(lock);
    httpd_resp_set_type(req, "application/json");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    return httpd_resp_sendstr(req, body);
}
static esp_err_t failure(httpd_req_t *req, const char *status, const char *message) {
    emergency_stop();
    httpd_resp_set_status(req, status);
    httpd_resp_set_type(req, "application/json");
    return httpd_resp_sendstr(req, message);
}
// Browsers must use the embedded page; JSON and same-origin checks prevent
// cross-site form / fetch commands. No permissive CORS headers are emitted.
static bool allowed_origin(httpd_req_t *req) {
    char origin[80];
    size_t len = httpd_req_get_hdr_value_len(req, "Origin");
    if (!len) return true; // native clients / same-origin clients may omit it
    if (len >= sizeof(origin) || httpd_req_get_hdr_value_str(req, "Origin", origin, sizeof(origin)) != ESP_OK) return false;
    return strcmp(origin, "http://192.168.4.1") == 0 || strcmp(origin, "http://192.168.4.1:80") == 0;
}
static cJSON *read_json(httpd_req_t *req) {
    char type[48];
    if (!allowed_origin(req) || req->content_len == 0 || req->content_len > 384 ||
        httpd_req_get_hdr_value_str(req, "Content-Type", type, sizeof(type)) != ESP_OK ||
        (strcmp(type, "application/json") && strcmp(type, "application/json; charset=utf-8"))) return NULL;
    char body[385];
    size_t read = 0;
    while (read < req->content_len) {
        int count = httpd_req_recv(req, body + read, req->content_len - read);
        if (count <= 0) return NULL;
        read += count;
    }
    body[read] = '\0';
    cJSON *json = cJSON_ParseWithOpts(body, NULL, true);
    if (!cJSON_IsObject(json)) { cJSON_Delete(json); return NULL; }
    return json;
}
static bool read_int(cJSON *json, const char *key, int min, int max, int32_t *out) {
    cJSON *value = cJSON_GetObjectItemCaseSensitive(json, key);
    if (!cJSON_IsNumber(value) || !isfinite(value->valuedouble) ||
        value->valuedouble < min || value->valuedouble > max ||
        value->valuedouble != (double)value->valueint) return false;
    *out = value->valueint;
    return true;
}
static esp_err_t drive_handler(httpd_req_t *req) {
    cJSON *json = read_json(req);
    int32_t left, right;
    bool valid = json && read_int(json, "left", -100, 100, &left) && read_int(json, "right", -100, 100, &right);
    cJSON_Delete(json);
    if (!valid) return failure(req, "400 Bad Request", "{\"error\":\"invalid drive\"}");
    xSemaphoreTake(lock, portMAX_DELAY);
    // Check deadline here too, so a late packet cannot beat the watchdog task.
    if (car_expired(armed && (left_speed || right_speed), esp_timer_get_time(), last_command)) stop_locked();
    if (!armed && (left || right)) {
        xSemaphoreGive(lock);
        return failure(req, "409 Conflict", "{\"error\":\"arm first\"}");
    }
    output_locked(left, right);
    last_command = esp_timer_get_time();
    xSemaphoreGive(lock);
    return send_status(req);
}
static esp_err_t arm_handler(httpd_req_t *req) {
    cJSON *json = read_json(req);
    cJSON *value = cJSON_GetObjectItemCaseSensitive(json, "armed");
    if (!cJSON_IsBool(value)) { cJSON_Delete(json); return failure(req, "400 Bad Request", "{\"error\":\"invalid arm\"}"); }
    bool enable = cJSON_IsTrue(value);
    cJSON_Delete(json);
    xSemaphoreTake(lock, portMAX_DELAY);
    output_locked(0, 0);
    armed = enable;
    last_command = esp_timer_get_time();
    xSemaphoreGive(lock);
    return send_status(req);
}
static esp_err_t stop_handler(httpd_req_t *req) {
    emergency_stop();
    return send_status(req);
}
static esp_err_t config_handler(httpd_req_t *req) {
    emergency_stop();
    cJSON *json = read_json(req);
    car_config_t next;
    cJSON *li = cJSON_GetObjectItemCaseSensitive(json, "left_invert");
    cJSON *ri = cJSON_GetObjectItemCaseSensitive(json, "right_invert");
    bool valid = json && read_int(json, "left_neutral", 1400, 1600, &next.left_neutral) &&
        read_int(json, "right_neutral", 1400, 1600, &next.right_neutral) &&
        read_int(json, "max_delta", 100, 500, &next.max_delta) && cJSON_IsBool(li) && cJSON_IsBool(ri);
    if (valid) { next.left_invert = cJSON_IsTrue(li); next.right_invert = cJSON_IsTrue(ri); }
    cJSON_Delete(json);
    if (!valid) return failure(req, "400 Bad Request", "{\"error\":\"invalid calibration\"}");
    // Stop first; flash writing takes place with motors already at neutral.
    if (persist_config(&next) != ESP_OK) return failure(req, "500 Internal Server Error", "{\"error\":\"save failed\"}");
    xSemaphoreTake(lock, portMAX_DELAY);
    config = next;
    stop_locked();
    xSemaphoreGive(lock);
    ESP_LOGI(TAG, "Calibration saved: left=%ld right=%ld", (long)next.left_neutral, (long)next.right_neutral);
    return send_status(req);
}
static esp_err_t index_handler(httpd_req_t *req) {
    httpd_resp_set_type(req, "text/html; charset=utf-8");
    httpd_resp_set_hdr(req, "Cache-Control", "no-store");
    httpd_resp_set_hdr(req, "X-Content-Type-Options", "nosniff");
    httpd_resp_set_hdr(req, "X-Frame-Options", "DENY");
    return httpd_resp_send(req, index_start, index_end - index_start - 1);
}
static void wifi_event(void *arg, esp_event_base_t base, int32_t id, void *data) {
    (void)arg; (void)base; (void)data;
    if (id == WIFI_EVENT_AP_STADISCONNECTED || id == WIFI_EVENT_AP_STOP) {
        emergency_stop();
        ESP_LOGW(TAG, "Wi-Fi disconnected: STOP");
    }
}
static void start_wifi(void) {
    // Seeed XIAO ESP32C6 RF switch: enable, select onboard antenna.
    ESP_ERROR_CHECK(gpio_set_direction(GPIO_NUM_3, GPIO_MODE_OUTPUT));
    ESP_ERROR_CHECK(gpio_set_level(GPIO_NUM_3, 0));
    ESP_ERROR_CHECK(gpio_set_direction(GPIO_NUM_14, GPIO_MODE_OUTPUT));
    ESP_ERROR_CHECK(gpio_set_level(GPIO_NUM_14, 0));
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_t *netif = esp_netif_create_default_wifi_ap();
    assert(netif);
    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&init));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, wifi_event, NULL));
    ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));
    wifi_config_t ap = {.ap = {
        .ssid = AP_SSID,
        .ssid_len = sizeof(AP_SSID) - 1, .channel = 6, .max_connection = 1,
        .authmode = WIFI_AUTH_WPA2_PSK, .pmf_cfg = {.required = false}
    }};
    memcpy(ap.ap.password, AP_PASSWORD, strlen(AP_PASSWORD) + 1);
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_AP));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP, &ap));
    ESP_ERROR_CHECK(esp_wifi_start());
    ESP_ERROR_CHECK(esp_wifi_set_ps(WIFI_PS_NONE));
}
void app_main(void) {
    esp_err_t err = nvs_flash_init();
    // Do not silently erase pre-existing calibration or another app's NVS.
    ESP_ERROR_CHECK(err);
    load_config();
    lock = xSemaphoreCreateMutex();
    assert(lock);
    ledc_timer_config_t timer = {
        .speed_mode = LEDC_LOW_SPEED_MODE, .duty_resolution = LEDC_TIMER_14_BIT,
        .timer_num = LEDC_TIMER_0, .freq_hz = CAR_PWM_HZ, .clk_cfg = LEDC_AUTO_CLK
    };
    ESP_ERROR_CHECK(ledc_timer_config(&timer));
    const int pins[] = {CAR_LEFT_GPIO, CAR_RIGHT_GPIO};
    const int neutral[] = {config.left_neutral, config.right_neutral};
    for (int i = 0; i < 2; ++i) {
        ledc_channel_config_t channel = {
            .gpio_num = pins[i], .speed_mode = LEDC_LOW_SPEED_MODE,
            .channel = (ledc_channel_t)i, .timer_sel = LEDC_TIMER_0,
            .intr_type = LEDC_INTR_DISABLE, .duty = car_duty(neutral[i]), .hpoint = 0
        };
        ESP_ERROR_CHECK(ledc_channel_config(&channel));
    }
    emergency_stop();
    const size_t password_length = strlen(AP_PASSWORD);
    if (password_length < 8 || password_length > 63) {
        ESP_LOGE(TAG, "Set a WPA2 hotspot password (8 to 63 bytes) with idf.py menuconfig");
        return;
    }
    if (xTaskCreate(watchdog_task, "car_watchdog", 3072, NULL, 10, NULL) != pdPASS) abort();
    start_wifi();
    httpd_config_t server_config = HTTPD_DEFAULT_CONFIG();
    server_config.stack_size = 6144;
    server_config.recv_wait_timeout = 1;
    server_config.send_wait_timeout = 1;
    server_config.lru_purge_enable = true;
    httpd_handle_t server;
    ESP_ERROR_CHECK(httpd_start(&server, &server_config));
    const httpd_uri_t routes[] = {
        {.uri = "/", .method = HTTP_GET, .handler = index_handler},
        {.uri = "/api/status", .method = HTTP_GET, .handler = send_status},
        {.uri = "/api/drive", .method = HTTP_POST, .handler = drive_handler},
        {.uri = "/api/arm", .method = HTTP_POST, .handler = arm_handler},
        {.uri = "/api/stop", .method = HTTP_POST, .handler = stop_handler},
        {.uri = "/api/config", .method = HTTP_POST, .handler = config_handler},
    };
    for (size_t i = 0; i < sizeof(routes)/sizeof(routes[0]); ++i)
        ESP_ERROR_CHECK(httpd_register_uri_handler(server, &routes[i]));
    ESP_LOGI(TAG, "READY XIAO ESP32C6 left D8=GPIO%d right D9=GPIO%d, PWM 50 Hz", CAR_LEFT_GPIO, CAR_RIGHT_GPIO);
    ESP_LOGI(TAG, "Wi-Fi: %s | http://192.168.4.1 | boot STOP / disarmed", AP_SSID);
}
