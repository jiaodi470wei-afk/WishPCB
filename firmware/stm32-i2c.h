/* Included by bringup.c only for populated PB6/PB7 buses.
 * Open drain, external R4/R5 pull-ups. Single master. Release the bus if SCL
 * times out. A read probe never writes an EEPROM data byte. */
#pragma once
#define SCL BIT(6)
#define SDA BIT(7)
#if F030
#define BUS_WRITE REG(PB+0x18u)
#define BUS_READ  REG(PB+0x10u)
#else
#define BUS_WRITE REG(PB+0x10u)
#define BUS_READ  REG(PB+0x08u)
#endif
static void bus_pins(void){
    BUS_WRITE=SCL|SDA;
#if F030
    REG(PB+4u)|=SCL|SDA;
    REG(PB)=(REG(PB)&~(15u<<12))|(5u<<12);
    /* PB6 and PB7 each have two mode bits. Preserve PB8/PB9. */
#else
    REG(PB)=(REG(PB)&0x00ffffffu)|0x66000000u;
#endif
}
static void half_period(void){
    /* SysTick down counter. 6 us nominal plus software overhead, <100 kHz. */
    const u32 start=CVR,cycles=6u*(sys_hz==TARGET_HZ?(TARGET_HZ/1000000u):8u);
    for(;;){
        const u32 now=CVR;
        if((start>=now?start-now:RVR+1u+start-now)>=cycles)return;
    }
}
static int clock_high(void){
    BUS_WRITE=SCL;
    if(!wait_bits(&BUS_READ,SCL,SCL)){ BUS_WRITE=SCL|SDA;return 0; }
    half_period();
    return 1;
}
static int bus_start(void){
    BUS_WRITE=SDA;half_period();
    if(!clock_high()||!(BUS_READ&SDA))return 0;
    BUS_WRITE=SDA<<16;half_period();
    BUS_WRITE=SCL<<16;
    return 1;
}
static void bus_stop(void){
    BUS_WRITE=SDA<<16;half_period();
    (void)clock_high();
    BUS_WRITE=SDA;half_period();
}
static int bus_bit(int released){
    BUS_WRITE=released?SDA:(SDA<<16);
    half_period();
    if(!clock_high())return -1;
    int high=(BUS_READ&SDA)!=0;
    BUS_WRITE=SCL<<16;
    return high;
}
static int bus_out(u32 byte){
    for(u32 mask=128u;mask;mask>>=1){
        if(bus_bit((byte&mask)!=0)<0)return 0;
    }
    return bus_bit(1)==0;
}
static int bus_in(unsigned char *dest,int last){
    u32 n=0;
    for(int i=0;i<8;i++){
        int bit=bus_bit(1);
        if(bit<0)return 0;
        n=n*2u+(u32)bit;
    }
    if(bus_bit(last)<0)return 0;  /* NACK ends the last byte. */
    *dest=(unsigned char)n;
    return 1;
}

#if HAS_TMP75
volatile int temp_centi_c;
volatile u32 temperature_ok;
static int read_tmp75(unsigned char *data){
    if(!bus_start())return 0;
    int ok=bus_out(0x90u)&&bus_out(0)&&bus_start()&&bus_out(0x91u)&&
           bus_in(data,0)&&bus_in(data+1,1);
    bus_stop();
    if(ok){
        /* Left-aligned signed two's complement, reset resolution 0.5 C. */
        int n=(short)(((u32)data[0]<<8)|data[1]);
        temp_centi_c=n>=0?(n*100+128)>>8:-(((-n)*100+128)>>8);
    }
    return ok;
}
#endif
#if EEPROM_BYTES
volatile u32 eeprom_ok;
static int eeprom_pointer(u32 address){
    return bus_out(0xa0u)&&bus_out(address>>8)&&bus_out(address&255u);
}
static int eeprom_read(u32 address,unsigned char *data,u32 count){
    if(!count||address>=EEPROM_BYTES||count>EEPROM_BYTES-address||!bus_start())return 0;
    int ok=eeprom_pointer(address)&&bus_start()&&bus_out(0xa1u);
    for(u32 i=0;i<count&&ok;i++)ok=bus_in(data+i,i+1u==count);
    bus_stop();
    return ok;
}
#if WISH_LOG_ENABLE
static int eeprom_write16(u32 address,const unsigned char *data){
    /* All supported pages are multiples of 16. Never issue a cross-page write. */
    if((address&15u)||address>EEPROM_BYTES-16u||!bus_start())return 0;
    int ok=eeprom_pointer(address);
    for(u32 i=0;i<16&&ok;i++)ok=bus_out(data[i]);
    bus_stop();
    if(!ok)return 0;
    const u32 start=ticks;
    while(ticks-start<15u){
        if(!bus_start())return 0;
        ok=bus_out(0xa0u);
        bus_stop();
        if(ok)return 1;
    }
    return 0;
}
#endif
#endif
