#pragma once
#include "platform.h"

/* RX is interrupt-driven. An EEPROM write, a full preset transmission
   or a slow bus must not force a poll before the next byte arrives. */
#define US1 0x40013800u
#define SERIAL_TX(b) REG((b)+(F030?0x28u:4u))
#define SERIAL_FLAGS(b) REG((b)+(F030?0x1cu:0u))
#define SERIAL_CTL(b) REG((b)+(F030?0u:12u))
static inline void serial_output(u32 uart,uint8_t byte){
    if(wait_bits(&SERIAL_FLAGS(uart),BIT(7),BIT(7)))SERIAL_TX(uart)=byte;
    else tx_error=1;
}
static inline void data_port(u32 base,uint8_t tx,u32 divider,int receive){
    REG(base+(F030?12u:8u))=divider;
    SERIAL_CTL(base)=BIT(F030?0:13)|BIT(3)|(receive?(BIT(2)|BIT(5)):0u);
    drive(tx,1);
    configure(tx,ALT,1);
}

#if HOST_LINK
#define RING_MASK 511u
static volatile uint8_t incoming[RING_MASK+1u],lost_rx;
static volatile unsigned read_at,write_at;
static void serial_irq(void){
    const u32 flags=SERIAL_FLAGS(US1);
    if(!(flags&47u))return;
    const uint8_t v=(uint8_t)REG(US1+(F030?0x24u:4u));
    if(flags&15u){
#if F030
        REG(US1+0x20u)=flags&15u;
#endif
        lost_rx=1;
        return;
    }
    unsigned next=(write_at+1u)&RING_MASK;
    if(next==read_at){lost_rx=1;return;}
    incoming[write_at]=v;
    write_at=next;
}
#endif
static inline void ports_start(void){
#if HOST_LINK
    APB2|=BIT(14);
    (void)APB2;
    configure(10,F030?ALT:IN,1);
    data_port(US1,9,HOST_DIVISOR,1);
    REG(0xe000e100u+(RX_VECTOR/32u)*4u)=BIT(RX_VECTOR%32u);
#endif
#if INSTRUMENT_USART
#if INSTRUMENT_USART == 1
    APB2|=BIT(14);
    (void)APB2;
#else
    APB1|=BIT(INSTRUMENT_USART==2?17:18);
    (void)APB1;
#endif
    data_port(EXT_PORT,EXT_PIN,F_CPU/31250u,0);
#endif
}
static inline void switch_input(uint8_t p){
    const unsigned pin=p&15u;
    drive(p,1);
#if F030
    input(p);
    field(port(p)+12,pin*2,3,1);
#else
    field(port(p)+(pin>>3)*4,(pin&7u)*4,15,8);
#endif
}

/* Values below 48 refer to MCU pins. 48..79 are TCA9555 ports. */
static uint16_t level[2]={65535u,65535u},prior_level[2],sampled[2];
static uint16_t inputs[2]={65535u,65535u};
static uint8_t online[2];
static inline unsigned bank_id(uint8_t p){return (p>>4)-3u;}
static inline void endpoint(uint8_t p,uint8_t in,uint8_t high){
    if(p<48u){
        if(in)switch_input(p);
        else output(p,high);
    }else if(!in){
        const uint16_t bit=(uint16_t)BIT(p&15u);
        const unsigned i=bank_id(p);
        inputs[i]&=(uint16_t)~bit;
        if(!high)level[i]&=(uint16_t)~bit;
    }
}
static inline int low(uint8_t p){
    if(p<48u)return !sense(p);
    return !(sampled[bank_id(p)]&BIT(p&15u));
}
static inline void signal_level(uint8_t p,uint8_t high){
    if(p<48u){drive(p,high);return;}
    const uint16_t bit=(uint16_t)BIT(p&15u);
    const unsigned i=bank_id(p);
    if(high)level[i]|=bit;
    else level[i]&=(uint16_t)~bit;
}

#if LOCAL_BUS
#include "i2c.h"
#else
static inline void bus_ready(void){}
static inline int transfer(uint8_t address,const uint8_t *tx,uint8_t nw,uint8_t *rx,uint8_t nr){
    (void)address;(void)tx;(void)nw;(void)rx;(void)nr;return 0;
}
#endif

static inline int register16(unsigned bank,uint8_t reg,uint16_t bits){
    const uint8_t cmd[]={reg,(uint8_t)bits,(uint8_t)(bits>>8)};
    return transfer((uint8_t)(32+bank),cmd,3,0,0);
}
static inline int expand_inputs(unsigned bank){
    uint8_t read[2]={0,0},reg=0;
    if(!online[bank]){
        if(!register16(bank,2,level[bank])||!register16(bank,4,0)||!register16(bank,6,inputs[bank]))return 0;
        prior_level[bank]=level[bank];
        online[bank]=1;
    }
    if(!transfer((uint8_t)(32+bank),&reg,1,read,2)){
        online[bank]=0;
        return 0;
    }
    sampled[bank]=from_le(read);
    return 1;
}
static inline int expand_outputs(unsigned bank){
    if(!online[bank])return 0;
    if(prior_level[bank]==level[bank])return 1;
    if(!register16(bank,2,level[bank])){online[bank]=0;return 0;}
    prior_level[bank]=level[bank];
    return 1;
}
static int load_page(uint16_t address,uint8_t *bytes){
    const uint8_t begin[2]={(uint8_t)(address>>8),(uint8_t)address};
    return transfer(0x50,begin,2,bytes,32);
}
static int store_page(uint16_t address,const uint8_t *bytes){
    uint8_t cmd[34]={(uint8_t)(address>>8),(uint8_t)address};
    if((address&31u)||address>=8192u)return 0;
    for(unsigned i=0;i<32;i++)cmd[2+i]=bytes[i];
    if(!transfer(0x50,cmd,34,0,0))return 0;
    /* Acknowledge polling. The other valid page has not been touched. */
    for(unsigned n=0;n<12;n++){
        wait_ms(1);
        if(transfer(0x50,0,0,0,0))return 1;
    }
    return 0;
}
static inline void dac_frame(uint8_t out[8],const Preset *data,unsigned count){
    for(unsigned i=0;i<4;i++){
        uint16_t v=i<count?data->value[i]:0;
        out[2*i]=(uint8_t)(v>>8);
        out[2*i+1]=(uint8_t)v;
    }
}
static inline int set_voltages(const Preset *data,unsigned count){
    static uint8_t ready=0,last[8];
    uint8_t tx[8];
    if(!count)return 1;
    dac_frame(tx,data,count);
    if(!ready){
        /* Volatile VREF select, A..D use VDD. LDAC is grounded.
           No EEPROM operation is sent to the MCP4728. */
        const uint8_t use_vdd=0x80;
        if(!transfer(0x60,&use_vdd,1,0,0))return 0;
    }else if(!memcmp(last,tx,8))return 1;
    if(!transfer(0x60,tx,8,0,0)){ready=0;return 0;}
    memcpy(last,tx,8);ready=1;return 1;
}
