#pragma once
/* Single master. Open drain on both pins. The local 2.2k pulls go to
 * 3V3. Only a released pin may be sampled HIGH, never drive the bus high. */
static uint8_t ck,da;
static void select_bus(unsigned n){
    ck=clock_pin[n];da=data_pin[n];
}
static void low(void){bus_set(ck,0);}
static void data_bit(unsigned v){bus_set(da,v!=0);}
static int high(void){
    bus_set(ck,1);
    for(unsigned n=0;n<100;n++){
        if(sense(ck))return 1;
        wait_us(1);
    }
    return 0;
}
static int stop_bus(void){
    low();wait_us(1);data_bit(0);wait_us(2);
    int ok=high();
    wait_us(3);data_bit(1);wait_us(3);
    return ok&&sense(da);
}
static int bus_clear(unsigned n){
    select_bus(n);
    data_bit(1);
    if(!high())return 0;
    for(unsigned i=0;i<9&&!sense(da);++i){
        low();wait_us(4);if(!high())return 0;wait_us(4);
    }
    return stop_bus();
}
static int start_bus(void){
    data_bit(1);wait_us(3);
    if(!high())return 0;
    wait_us(3);
    if(!sense(da))return 0;
    data_bit(0);wait_us(3);low();
    return 1;
}
static int cycle(unsigned value){
    data_bit(value);wait_us(3);
    if(!high())return -1;
    wait_us(3);
    int level=sense(da);
    low();
    return level;
}
static int push(uint8_t value){
    for(unsigned i=0;i<8;++i){
        unsigned bit=value>>7;
        if(cycle(bit)!=(int)bit)return 0;
        value<<=1;
    }
    return cycle(1)==0;
}
static int pull(uint8_t *value,int last){
    unsigned v=0;
    for(unsigned i=0;i<8;++i){
        int b=cycle(1);if(b<0)return 0;
        v=(v<<1)|(unsigned)b;
    }
    if(cycle(last)!=last)return 0;
    *value=(uint8_t)v;
    return 1;
}
static int begin_device(unsigned bus,uint8_t addr){
    select_bus(bus);
    return start_bus()&&push((uint8_t)(addr<<1));
}
static int begin_read(uint8_t addr){
    return start_bus()&&push((uint8_t)((addr<<1)|1u));
}
static int chip_write(unsigned i,uint8_t reg,uint16_t data){
    int ok=begin_device(chips[i].bus,chips[i].addr)&&push(reg)&&push(data>>8)&&push(data&255);
    return stop_bus()&&ok;
}
static int chip_read(unsigned i,uint8_t reg,uint16_t *data){
    uint8_t a=0,b=0;
    int ok=begin_device(chips[i].bus,chips[i].addr)&&push(reg)&&begin_read(chips[i].addr)&&pull(&a,0)&&pull(&b,1);
    *data=(uint16_t)((a<<8)|b);
    return stop_bus()&&ok;
}
#if ARCHIVE
static int fram_write(uint16_t pos,const uint8_t *src,unsigned n){
    if(!n||pos>=FRAM_BYTES||n>FRAM_BYTES-pos)return 0;
    int ok=begin_device(2,0x50)&&push(pos>>8)&&push(pos&255);
    while(n--&&ok)ok=push(*src++);
    return stop_bus()&&ok;
}
static int fram_read(uint16_t pos,uint8_t *dst,unsigned n){
    if(!n||pos>=FRAM_BYTES||n>FRAM_BYTES-pos)return 0;
    int ok=begin_device(2,0x50)&&push(pos>>8)&&push(pos&255)&&begin_read(0x50);
    while(n&&ok){--n;ok=pull(dst++,!n);}
    return stop_bus()&&ok;
}
#endif
