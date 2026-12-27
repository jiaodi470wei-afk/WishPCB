/* ATmega168PA/328P, internal RC. Does not change fuses or program EEPROM. */
#pragma once
#include <avr/io.h>
#include <avr/interrupt.h>
#include <avr/power.h>
#include <util/atomic.h>
#include <util/delay.h>
#include <avr/pgmspace.h>

static volatile uint32_t elapsed_ms;
static volatile uint8_t remainder;
ISR(TIMER0_OVF_vect) {
    /* 8 MHz, /64, 256 counts = 2 ms + 6/125 ms. */
    elapsed_ms += 2;
    remainder += 6;
    if (remainder>=125) { remainder -= 125; ++elapsed_ms; }
}
static uint32_t now_ms(void) {
    uint32_t n;
    ATOMIC_BLOCK(ATOMIC_RESTORESTATE) { n = elapsed_ms; }
    return n;
}
static inline void board_clock(void) {
    clock_prescale_set(clock_div_1);
    TCCR0A = _BV(WGM01) | _BV(WGM00);
    TCCR0B = _BV(CS01) | _BV(CS00);
    TIMSK0 = _BV(TOIE0);
    sei();
}
static inline void wait_us(uint16_t us) { while (us--) _delay_us(1); }
static inline void wait_ms(uint16_t ms) { while (ms--) _delay_ms(1); }

#define BIT_P(p) ((uint8_t)_BV((p) & 7))
#define PORT_OF(p) (*(((p)>>3)==1?&PORTB:((p)>>3)==2?&PORTC:&PORTD))
#define DDR_OF(p) (*(((p)>>3)==1?&DDRB:((p)>>3)==2?&DDRC:&DDRD))
#define INPUT_OF(p) (*(((p)>>3)==1?&PINB:((p)>>3)==2?&PINC:&PIND))
static inline void drive(uint8_t p, uint8_t high) {
    if (high) PORT_OF(p) |= BIT_P(p);
    else PORT_OF(p) &= (uint8_t)~BIT_P(p);
}
static inline void output(uint8_t p, uint8_t level) { drive(p,level); DDR_OF(p) |= BIT_P(p); }
static inline void input(uint8_t p) { DDR_OF(p) &= (uint8_t)~BIT_P(p); drive(p,0); }
static inline uint8_t sense(uint8_t p) { return !!(INPUT_OF(p) & BIT_P(p)); }
/* Open drain by switching between output low and high impedance. */
static inline void bus_pin(uint8_t p) { input(p); }
static inline void bus_set(uint8_t p,uint8_t high) {
    if (high) DDR_OF(p) &= (uint8_t)~BIT_P(p);
    else DDR_OF(p) |= BIT_P(p);
}
static inline void uart_init(void) {
    UBRR0 = (uint16_t)((F_CPU+8UL*9600)/(16UL*9600)-1);
    UCSR0A = 0;
    UCSR0B = _BV(TXEN0) | _BV(RXEN0);
    UCSR0C = _BV(UCSZ01) | _BV(UCSZ00);
}
static inline void emit(uint8_t c) { while (!(UCSR0A & _BV(UDRE0))) {} UDR0=c; }
static inline int receive(void) { return (UCSR0A & _BV(RXC0)) ? (int)UDR0 : -1; }

#if ADC_COUNT
static uint8_t adc_begin(void) {
    ADMUX = _BV(REFS0);
    for(uint8_t i=0;i<ADC_COUNT;++i) if(analog_inputs[i]<6) DIDR0 |= _BV(analog_inputs[i]);
    ADCSRA = _BV(ADEN) | _BV(ADPS2) | _BV(ADPS1);
    return 1;
}
static uint16_t adc_read(uint8_t channel) {
    ADMUX = _BV(REFS0) | channel;
    ADCSRA |= _BV(ADSC);
    uint16_t limit = 60000;
    while ((ADCSRA & _BV(ADSC)) && --limit) {}
    return limit?ADC:0xFFFFU;
}
#endif

#if PWM_COUNT && TEST_PWM
static void pwm_test(void) {
    /* Fast PWM, 8-bit resolution, 25% duty. Keep the Timer0 timebase. */
    TCCR1A = _BV(WGM10);
    TCCR1B = _BV(WGM12) | _BV(CS11) | _BV(CS10);
    TCCR2A = _BV(WGM21) | _BV(WGM20);
    TCCR2B = _BV(CS22);
    for(uint8_t i=0;i<PWM_COUNT;++i) {
        output(pwm_lines[i].pin,0);
        switch(pwm_lines[i].timer*2+pwm_lines[i].channel) {
          case 1: OCR0A=63; TCCR0A |= _BV(COM0A1); break;
          case 2: OCR0B=63; TCCR0A |= _BV(COM0B1); break;
          case 3: OCR1A=63; TCCR1A |= _BV(COM1A1); break;
          case 4: OCR1B=63; TCCR1A |= _BV(COM1B1); break;
          case 6: OCR2B=63; TCCR2A |= _BV(COM2B1); break;
        }
    }
}
#endif
