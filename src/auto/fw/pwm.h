#pragma once
/* PCA9685PW. OE is held high by R12 until all channels are off and the
 * register readback agrees. This connector is for logic signals only. */
static uint8_t bank_fault=1;
static uint8_t pca_write(uint8_t reg,uint8_t value){
    uint8_t b[2]={reg,value};
    return transfer(0x40,b,2,0,0);
}
static uint8_t pca_check(uint8_t reg,uint8_t mask,uint8_t value){
    uint8_t v;
    return transfer(0x40,&reg,1,&v,1)&&(v&mask)==value;
}
static uint8_t pca_set(uint8_t channel,uint16_t ticks_high){
    if(channel>OUT_COUNT||ticks_high>4096||(!channel&&ticks_high))return 0;
    if(!channel)drive(P_OE,1);
    const uint8_t start=channel?(uint8_t)(6+4*(channel-1)):0xfa;
    uint8_t b[]={start,0,ticks_high==4096?0x10:0,
        (uint8_t)ticks_high,ticks_high?(uint8_t)((ticks_high>>8)&15):0x10};
    uint8_t check[4];
    uint8_t ok=transfer(0x40,b,5,0,0);
    /* ALL_LED writes update every LEDn register. Verify a real channel. */
    uint8_t addr=channel?start:6;
    if(ok)ok=transfer(0x40,&addr,1,check,4);
    for(uint8_t i=0;ok&&i<4;++i)if(check[i]!=b[i+1])ok=0;
    if(!ok){drive(P_OE,1);bank_fault=1;return 0;}
    if(!bank_fault&&channel)drive(P_OE,0);
    return 1;
}
static uint8_t pca_init(void){
    drive(P_OE,1);
    bank_fault=1;
    /* Auto-increment, sleep, internal oscillator. Disable broadcast ACKs.
     * OUTDRV=1, OUTNE=00: disabled signals are LOW, not high impedance. */
    if(!pca_write(0,0x30)||!pca_write(1,0x04)||!pca_write(0xfe,PRE_SCALE)||!pca_write(0,0x20))return 0;
    wait_ms(2);
    if(!pca_write(0,0xa0)||!pca_check(0,0x7f,0x20)||!pca_check(1,0x1f,4)||
       !pca_check(0xfe,255,PRE_SCALE)||!pca_set(0,0))return 0;
    bank_fault=0;
#if TEST_PWM
    for(uint8_t ch=1;ch<=OUT_COUNT;++ch)if(!pca_set(ch,1024))return 0;
#endif
    return 1;
}
#if HAS_UART
/* Fixed length UART frame: @01=2048*HH LF. CRC-8/0x31 starts at 0xff
 * and covers exactly the seven ASCII bytes after the @ sign. */
static uint8_t pca_digit(uint8_t v){
    if(v>='0'&&v<='9')return v-'0';
    if(v>='A'&&v<='F')return v-'A'+10;
    return 255;
}
static int pca_frame(int ch,uint32_t ms,uint8_t *port_n,uint16_t *duty){
    static uint32_t first;
    static uint8_t buf[10],used,active;
    if(active&&(uint32_t)(ms-first)>250)active=0;
    if(ch=='@'){used=0;active=1;first=ms;return 0;}
    if(!active||ch<0)return 0;
    if(ch=='\r'&&used==10)return 0;
    if(ch!='\n'&&used<10){buf[used++]=(uint8_t)ch;return 0;}
    active=0;
    if(ch!='\n'||used!=10||buf[2]!='='||buf[7]!='*')return -1;
    uint8_t a=pca_digit(buf[8]),b=pca_digit(buf[9]);
    if(a>15||b>15||crc8(buf,7)!=(uint8_t)(a*16+b))return -1;
    for(uint8_t i=0;i<7;++i)if(i!=2&&pca_digit(buf[i])>9)return -1;
    uint8_t n=(uint8_t)(10*pca_digit(buf[0])+pca_digit(buf[1]));
    uint16_t level=0;
    for(uint8_t i=3;i<=6;++i)level=(uint16_t)(level*10+pca_digit(buf[i]));
    if(n>OUT_COUNT||level>4096||(!n&&level))return -1;
    *port_n=n;*duty=level;
    return 1;
}
#endif
