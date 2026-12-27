/* Only included in the host build. Hardware side effects stay in RAM. */
#pragma once
#include <assert.h>
#include <stdint.h>
#include <string.h>

typedef uint32_t u32;
#define BIT(n) (1u<<(n))
#define APB1 REG(0x4002101cu)
#define APB2 REG(0x40021018u)
enum {IN=0,OUT=1,ALT=2,ANALOG=3};
static uint32_t registers[128],addresses[128],used,tx_error,fake_now;
static uint8_t pins[48],modes[48];
static uint16_t analog[10];
static uint32_t *reg_at(uint32_t addr){
    for(unsigned i=0;i<used;i++)if(addresses[i]==addr)return &registers[i];
    assert(used<128);
    addresses[used]=addr;
    return &registers[used++];
}
#define REG(a) (*reg_at(a))
static inline uint32_t port(uint8_t p){return 0x48000000u+1024u*(p>>4);}
static inline void field(uint32_t a,uint32_t n,uint32_t mask,uint32_t data){
    uint32_t *r=reg_at(a);*r=(*r&~(mask<<n))|(data<<n);
}
static inline void drive(uint8_t p,uint8_t high){assert(p<48);pins[p]=!!high;}
static inline void configure(uint8_t p,uint8_t mode,uint8_t af){(void)af;assert(p<48);modes[p]=mode;}
static inline void output(uint8_t p,uint8_t v){configure(p,OUT,0);drive(p,v);}
static inline void input(uint8_t p){configure(p,IN,0);}
static inline uint8_t sense(uint8_t p){return pins[p];}
static inline void fault(void){assert(!"fault");}
static inline uint32_t now_ms(void){return fake_now;}
static inline int wait_bits(volatile uint32_t *p,uint32_t mask,uint32_t value){return (*p&mask)==value;}
static inline void wait_ms(uint32_t elapsed){fake_now+=elapsed;}
static inline void board_clock(void){fake_now=0;}
static inline int adc_begin(void){for(unsigned i=0;i<config.knobs+config.analog_in;i++)configure(analog_pins[i],ANALOG,0);return 1;}
static inline uint16_t adc_read(uint8_t channel){assert(channel<10);return analog[channel];}
