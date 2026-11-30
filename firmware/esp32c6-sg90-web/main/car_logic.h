#pragma once
#include <stdbool.h>
#include <stdint.h>

#define CAR_LEFT_GPIO 19
#define CAR_RIGHT_GPIO 20
#define CAR_TIMEOUT_US 600000LL
#define CAR_PWM_HZ 50
#define CAR_PWM_BITS 14

typedef struct {
    int32_t left_neutral;
    int32_t right_neutral;
    int32_t left_invert;
    int32_t right_invert;
    int32_t max_delta;
} car_config_t;

static inline car_config_t car_defaults(void) {
    return (car_config_t){1500, 1500, 0, 1, 400};
}
static inline bool car_valid_config(const car_config_t *c) {
    return c->left_neutral >= 1400 && c->left_neutral <= 1600 &&
           c->right_neutral >= 1400 && c->right_neutral <= 1600 &&
           (c->left_invert == 0 || c->left_invert == 1) &&
           (c->right_invert == 0 || c->right_invert == 1) &&
           c->max_delta >= 100 && c->max_delta <= 500;
}
static inline int car_pulse(int neutral, int invert, int delta, int speed) {
    if (speed > 100) speed = 100;
    if (speed < -100) speed = -100;
    int pulse = neutral + (invert ? -1 : 1) * speed * delta / 100;
    if (pulse < 900) pulse = 900;
    if (pulse > 2100) pulse = 2100;
    return pulse;
}
static inline uint32_t car_duty(int pulse_us) {
    return ((uint32_t)pulse_us * (1U << CAR_PWM_BITS) + 10000U) / 20000U;
}
static inline bool car_expired(bool armed, int64_t now, int64_t last) {
    return armed && now - last >= CAR_TIMEOUT_US;
}
