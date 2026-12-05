#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "driver/ledc.h"
#include "driver/usb_serial_jtag.h"
#include "esp_check.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

typedef struct {
    int8_t left;
    int8_t right;
    uint16_t ms;
} workshop_step_t;

#include "workshop_config.h"

#define LIVE_TIMEOUT_MS 250
#define RUN_TIMEOUT_MS 350
#define ARM_WINDOW_MS 2000
#define PWM_PERIOD_US 20000
#define PWM_RESOLUTION 14
#define STEP_COUNT (sizeof(workshop_steps) / sizeof(workshop_steps[0]))

_Static_assert(WORKSHOP_LEFT_GPIO != WORKSHOP_RIGHT_GPIO, "Choose two different servo signal GPIOs.");
_Static_assert(WORKSHOP_LEFT_DIRECTION == 1 || WORKSHOP_LEFT_DIRECTION == -1, "Invalid left direction.");
_Static_assert(WORKSHOP_RIGHT_DIRECTION == 1 || WORKSHOP_RIGHT_DIRECTION == -1, "Invalid right direction.");
_Static_assert(STEP_COUNT > 0 && STEP_COUNT <= 37, "Invalid number of workshop steps.");

typedef enum { IDLE, LIVE, COMPILED } drive_mode_t;

static const struct {
    int pin;
    int neutral;
    int span;
    int direction;
} servo[] = {
    {WORKSHOP_LEFT_GPIO, WORKSHOP_LEFT_NEUTRAL_US, WORKSHOP_LEFT_SPAN_US, WORKSHOP_LEFT_DIRECTION},
    {WORKSHOP_RIGHT_GPIO, WORKSHOP_RIGHT_NEUTRAL_US, WORKSHOP_RIGHT_SPAN_US, WORKSHOP_RIGHT_DIRECTION},
};

static drive_mode_t mode;
static bool armed;
static int64_t arm_until;
static int64_t command_until;
static int64_t step_until;
static size_t next_step;
static int current_left;
static int current_right;

static uint32_t duty_for(size_t wheel, int command) {
    const uint32_t pulse = (servo[wheel].neutral * 100 + command * servo[wheel].span * servo[wheel].direction + 50) / 100;
    return (pulse * (1U << PWM_RESOLUTION) + PWM_PERIOD_US / 2) / PWM_PERIOD_US;
}

static void init_pwm(void) {
    const ledc_timer_config_t timer = {
        .speed_mode = LEDC_LOW_SPEED_MODE,
        .timer_num = LEDC_TIMER_0,
        .duty_resolution = LEDC_TIMER_14_BIT,
        .freq_hz = 50,
        .clk_cfg = LEDC_AUTO_CLK,
    };
    ESP_ERROR_CHECK(ledc_timer_config(&timer));
    for (size_t wheel = 0; wheel < 2; wheel++) {
        const ledc_channel_config_t channel = {
            .gpio_num = servo[wheel].pin,
            .speed_mode = LEDC_LOW_SPEED_MODE,
            .channel = (ledc_channel_t) wheel,
            .timer_sel = LEDC_TIMER_0,
            .intr_type = LEDC_INTR_DISABLE,
            .duty = duty_for(wheel, 0),
            .hpoint = 0,
        };
        ESP_ERROR_CHECK(ledc_channel_config(&channel));
    }
}

static void output(int left, int right) {
    if (left == current_left && right == current_right) return;
    ESP_ERROR_CHECK(ledc_set_duty_and_update(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, duty_for(0, left), 0));
    ESP_ERROR_CHECK(ledc_set_duty_and_update(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_1, duty_for(1, right), 0));
    current_left = left;
    current_right = right;
}

static void reply(const char *message) {
    // A detached or slow serial reader must not stall the motor watchdog.
    usb_serial_jtag_write_bytes(message, strlen(message), 0);
}

static void stop_motion(const char *message) {
    output(0, 0);
    mode = IDLE;
    armed = false;
    reply(message);
}

static void tick(int64_t now) {
    if (armed && now >= arm_until) armed = false;
    if (mode != IDLE && now >= command_until) {
        stop_motion("STOP TIMEOUT\n");
        return;
    }
    if (mode != COMPILED || now < step_until) return;
    while (now >= step_until) {
        if (next_step >= STEP_COUNT || workshop_steps[next_step].ms == 0) {
            stop_motion("STOP RUN_DONE\n");
            return;
        }
        const workshop_step_t step = workshop_steps[next_step++];
        step_until += step.ms;
        if (now < step_until) output(step.left, step.right);
    }
}

static bool parse_drive(const char *line, int *left, int *right) {
    if (strncmp(line, "DRIVE ", 6) != 0) return false;
    const char *start = line + 6;
    char *end;
    const long lhs = strtol(start, &end, 10);
    if (end == start || *end != ' ' || lhs < -100 || lhs > 100) return false;
    start = end + 1;
    const long rhs = strtol(start, &end, 10);
    if (end == start || *end != '\0' || rhs < -100 || rhs > 100) return false;
    *left = (int) lhs;
    *right = (int) rhs;
    return true;
}

static void handle_line(const char *line, int64_t now) {
    int left, right;
    if (strcmp(line, "STOP") == 0) {
        stop_motion("OK STOP\n");
    } else if (strcmp(line, "PING") == 0 || strcmp(line, "KEEPALIVE") == 0) {
        if (mode == COMPILED) command_until = now + RUN_TIMEOUT_MS;
        if (line[0] == 'P') reply("READY SERVO-CAR/1\n");
    } else if (strcmp(line, "INFO") == 0) {
        reply("INFO WORKSHOP/1\n");
    } else if (strcmp(line, "ARM") == 0) {
        if (mode != IDLE) {
            reply("ERR STOP_REQUIRED\n");
        } else {
            armed = true;
            arm_until = now + ARM_WINDOW_MS;
            reply("OK ARM\n");
        }
    } else if (strcmp(line, "RUN") == 0) {
        if (!armed || mode != IDLE) {
            reply("ERR ARM_REQUIRED\n");
        } else {
            armed = false;
            mode = COMPILED;
            command_until = now + RUN_TIMEOUT_MS;
            step_until = now;
            next_step = 0;
            reply("OK RUN\n");
            tick(now);
        }
    } else if (parse_drive(line, &left, &right)) {
        if (mode == COMPILED) {
            reply("ERR STOP_REQUIRED\n");
        } else {
            armed = false;
            mode = left || right ? LIVE : IDLE;
            command_until = now + LIVE_TIMEOUT_MS;
            output(left, right);
        }
    } else {
        reply("ERR COMMAND\n");
    }
}

void app_main(void) {
    init_pwm();
    usb_serial_jtag_driver_config_t config = USB_SERIAL_JTAG_DRIVER_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&config));
    reply("READY SERVO-CAR/1\n");

    char line[48];
    size_t used = 0;
    bool invalid = false;
    for (;;) {
        unsigned char bytes[64];
        const int count = usb_serial_jtag_read_bytes(bytes, sizeof(bytes), 1);
        tick(esp_timer_get_time() / 1000);
        for (int index = 0; index < count; index++) {
            const unsigned char byte = bytes[index];
            if (byte == '\n' || byte == '\r') {
                if (!invalid && used) {
                    line[used] = '\0';
                    handle_line(line, esp_timer_get_time() / 1000);
                }
                invalid = false;
                used = 0;
            } else if (byte < 32 || byte > 126 || used >= sizeof(line) - 1) {
                invalid = true;
            } else if (!invalid) {
                line[used++] = (char) byte;
            }
        }
        if (count > 0) vTaskDelay(1);
    }
}
