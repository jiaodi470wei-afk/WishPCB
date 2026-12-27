/* CH32V003F4P6, default alternate functions. WCH CH32V003RM V1.9. */
#pragma once
#include <stdint.h>
#define REG(a) (*(volatile uint32_t *)(uintptr_t)(a))
#define BIT(n) (1UL << (n))
#define RCC_CTLR REG(0x40021000)
#define RCC_CFGR REG(0x40021004)
#define APB2EN REG(0x40021018)
#define APB1EN REG(0x4002101C)
#define ST_CTL REG(0xE000F000)
#define ST_CNT REG(0xE000F008)
#define ST_CMP REG(0xE000F010)
#define TICKS_MS (F_CPU / 8000UL)
static inline void board_clock(void) {
    /* Reset source is HSI 24 MHz. Keep the factory trim. */
#if F_CPU == 48000000UL
    REG(0x40022000) = (REG(0x40022000) & ~3UL) | 1UL;
    RCC_CTLR |= BIT(24);
    uint32_t limit = 1000000UL;
    while (!(RCC_CTLR & BIT(25)) && --limit) {}
    if (!limit) for (;;) {}
    RCC_CFGR = (RCC_CFGR & ~3UL) | 2UL;
    while ((RCC_CFGR & 12) != 8) {}
#elif F_CPU != 24000000UL
#error Unsupported HSI configuration
#endif
    APB2EN |= BIT(0) | BIT(2) | BIT(4) | BIT(5);
    ST_CTL = 0;
    ST_CMP = 0xFFFFFFFFUL;
    ST_CNT = 0;
    ST_CTL = 1; /* poll 32-bit free running HCLK / 8 */
}
static inline void wait_us(uint16_t us) {
    uint32_t n = (uint32_t)us * (F_CPU / 8000000UL), start = ST_CNT;
    while ((uint32_t)(ST_CNT - start) < n) {}
}
static inline void wait_ms(uint16_t ms) { while (ms--) wait_us(1000); }
static uint32_t now_ms(void) {
    static uint32_t tick, ms;
    uint32_t n = (uint32_t)(ST_CNT - tick) / TICKS_MS;
    ms += n;
    tick += n * TICKS_MS;
    return ms;
}

/* Pin = port index * 8 + bit. No writes to SWIO (PD1) or NRST (PD7). */
#define GPIO(p,off) REG(0x40010800UL + ((uint32_t)((p) >> 3) << 10) + (off))
static inline void gpio_mode(uint8_t p, uint8_t mode) {
    unsigned shift = (p & 7) * 4;
    GPIO(p,0) = (GPIO(p,0) & ~(15UL << shift)) | ((uint32_t)mode << shift);
}
static inline void drive(uint8_t p, uint8_t high) {
    GPIO(p,0x10) = BIT((p & 7) + (high ? 0 : 16));
}
static inline void output(uint8_t p, uint8_t level) { drive(p,level); gpio_mode(p,2); }
static inline uint8_t sense(uint8_t p) { return !!(GPIO(p,8) & BIT(p & 7)); }
static inline void bus_pin(uint8_t p) { drive(p,1); gpio_mode(p,6); }
static inline void bus_set(uint8_t p, uint8_t high) { drive(p,high); }
static inline void input(uint8_t p) { gpio_mode(p,4); }
static inline void uart_init(void) {
    APB2EN |= BIT(14);
    drive(P_TX,1);
    gpio_mode(P_TX,0xA);
    input(P_RX);
    REG(0x40013808) = (F_CPU + 4800UL) / 9600UL;
    REG(0x4001380C) = BIT(13) | BIT(3) | BIT(2);
}
static inline void emit(uint8_t c) {
    while (!(REG(0x40013800) & BIT(7))) {}
    REG(0x40013804) = c;
}
static inline int receive(void) { return (REG(0x40013800) & BIT(5)) ? (int)(REG(0x40013804) & 255U) : -1; }

#if ADC_COUNT
#define ADC_CTL REG(0x40012408)
static uint8_t adc_begin(void) {
    /* ADC clock = HCLK / 8. Long sample time for all exposed channels. */
    RCC_CFGR = (RCC_CFGR & ~(31UL << 11)) | (6UL << 11);
    APB2EN |= BIT(9);
    for (uint8_t i=0; i<ADC_COUNT; ++i) gpio_mode(analog_pins[i],0);
    REG(0x40012410) = 0x00FFFFFFUL;
    ADC_CTL = BIT(0) | BIT(20) | (7UL << 17);
    wait_ms(2);
    for (uint32_t cmd=8; cmd>=4; cmd >>= 1) {
        ADC_CTL |= cmd;
        uint32_t limit = 200000UL;
        while ((ADC_CTL & cmd) && --limit) {}
        if (!limit) return 0;
    }
    return 1;
}
static uint16_t adc_read(uint8_t channel) {
    REG(0x40012434) = channel;
    REG(0x40012400) = 0;
    ADC_CTL |= BIT(22);
    uint32_t limit = 200000UL;
    while (!(REG(0x40012400) & BIT(1)) && --limit) {}
    return limit ? (uint16_t)(REG(0x4001244C) & 1023) : 0xFFFFU;
}
#endif

#if PWM_COUNT && TEST_PWM
static void pwm_test(void) {
    APB2EN |= BIT(11);
    APB1EN |= BIT(0);
    for (uint8_t timer=1; timer<=2; ++timer) {
        uint32_t t = timer==1 ? 0x40012C00UL : 0x40000000UL;
        REG(t+0x28) = F_CPU/1000000UL - 1;
        REG(t+0x2C) = 999;
        for (uint8_t i=0;i<PWM_COUNT;++i) {
            if (pwm_lines[i].timer != timer) continue;
            unsigned q = pwm_lines[i].channel-1;
            REG(t+0x18+(q/2)*4) |= (0x68UL << ((q & 1)*8));
            REG(t+0x34+q*4) = 250;
            REG(t+0x20) |= BIT(q*4);
            gpio_mode(pwm_lines[i].pin,0xA);
        }
        if (timer==1) REG(t+0x44) |= BIT(15);
        REG(t+0x14) = 1;
        REG(t) = BIT(7) | BIT(0);
    }
}
#endif
