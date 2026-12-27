/* WishPCB. Pin and feature definitions come from the actual routed netlist. */
#include "board.h"
#include "platform.h"
#include "logic.h"
#if HAS_I2C
#include "i2c.h"
#endif
#include "sensors.h"
#ifdef ENV_RULES
#include "conditions.h"
#endif /* ENV_RULES */
#ifdef HAS_TILT
#include "tilt.h"
#include "adxl34x.h"
static tilt_t tilt={.ref={0,0,256}};
#endif /* HAS_TILT */
#if PARAM_BYTES
#include "parameters.h"
#endif
#if HAS_BANK
#include "pwm.h"
#endif
#if SLOT_COUNT
#include "records.h"
#endif

#if HAS_UART
#if defined(__AVR__)
static void text_flash(const char *s) {
    uint8_t c;
    while((c=pgm_read_byte(s++))!=0)emit(c);
}
#define PRINT(s) text_flash(PSTR(s))
#else
static void text_plain(const char *s) { while(*s)emit((uint8_t)*s++); }
#define PRINT(s) text_plain(s)
#endif
static void number(uint32_t n) {
    uint8_t digits[10],i=0;
    do { digits[i++]=(uint8_t)('0'+n%10UL); n/=10UL; } while(n);
    while(i)emit(digits[--i]);
}
static void fixed1(int32_t n) {
    if(n<0){emit('-');n=-n;}
    number((uint32_t)n/10);
    emit('.');emit((uint8_t)('0'+n%10));
}
static void values(const sample_t *v) {
    if(v->valid&TEMP_OK){ PRINT(" T=");fixed1(v->t); }
    if(v->valid&RH_OK){ PRINT(" RH=");fixed1(v->rh); }
#if HAS_LIGHT
    if(v->valid&LUX_OK){
        PRINT(" LX=");
        if(v->lx==LUX_LIMIT)emit('>');
        fixed1(v->lx);
    }
#endif
#ifdef HAS_TILT
    PRINT(" TILT=");
    if(tilt.valid)fixed1(tilt.angle);
    else PRINT("ERR");
#if TILT_ZERO_KEY
    PRINT(" ZERO=");number(tilt.zero);
#endif
    PRINT(" WAIT=");number(tilt.waiting);
#endif /* HAS_TILT */
    PRINT(" VALID=");number(v->valid);
    PRINT(" ALARM=");number(v->alarm);
}
#else
#define PRINT(x) ((void)0)
#define number(x) ((void)(x))
#define values(v) ((void)(v))
#endif

static uint8_t pressed_input(void) {
#if HAS_KEY
    return !sense(P_KEY);
#else
    return 0;
#endif
}
static void indicators(const sample_t *v,uint8_t pressed,uint8_t muted,uint32_t ms,uint8_t fault) {
    (void)v;(void)pressed;(void)muted;(void)ms;(void)fault;
#if HAS_LED
    uint8_t lit=fault?((ms/125)&1):ALARM_MASK?v->alarm:(pressed||ms%2000UL<100);
    drive(P_LED,!lit);
#endif
#if HAS_BUZZER
#ifdef HAS_TILT
#if ALARM_MASK == 8
    ms-=tilt.sounded;
#endif
#endif /* HAS_TILT */
    uint8_t sounding=ALARM_MASK?(v->alarm && !muted && ms%1500UL<200):pressed;
    drive(P_BEEP,sounding);
#endif
}

#if SLOT_COUNT && HAS_UART
static void dump_one(int ch) {
    static uint16_t cursor;
    if(ch=='R')cursor=next_slot;
    if(ch!='R'&&ch!='N'&&ch!='L')return;
    if(ch=='L')cursor=next_slot?next_slot-1U:SLOT_COUNT-1U;
    uint8_t buf[16];sample_t temp;
    PRINT("SLOT=");number(cursor);
    if(!record_read(cursor,buf))PRINT(" IO_ERROR");
    else if(record_decode(buf,&temp)){
        PRINT(" SEQ=");number(load32(buf));
        PRINT(" S=");number(load32(buf+4));
        values(&temp);
    }else PRINT(" EMPTY_OR_BAD_CRC");
    PRINT("\r\n");
    if(++cursor==SLOT_COUNT)cursor=0;
}
#endif

#if ADC_COUNT
static volatile uint16_t last_adc[ADC_COUNT];
#endif
int main(void) {
    board_clock();
#if HAS_BANK
    output(P_OE,1);
#endif
#if HAS_BUZZER
    output(P_BEEP,0);
#endif
#if HAS_LED
    output(P_LED,1);
#endif
#if HAS_KEY
    input(P_KEY);
#endif
#if HAS_SPI
    output(P_CS,1);
#endif
#if HAS_UART
    uart_init();
#endif
#if ADC_COUNT
    uint8_t adc_ok=adc_begin();
#endif
#if PWM_COUNT && TEST_PWM
    pwm_test();
#endif
    wait_ms(150);
    PRINT("WishPCB " BOARD_NAME "\r\n");
#if HAS_I2C
    bus_ready();
#endif
    uint8_t permanent_fault=0;
#if HAS_BANK
    if(!pca_init()){permanent_fault=1;PRINT("PWM_IO_ERROR\r\n");}
#endif
#if HAS_EEPROM
    if(!transfer(0x50,0,0,0,0)) { permanent_fault=1;PRINT("EEPROM_IO_ERROR\r\n"); }
#endif
#if PARAM_BYTES
    uint8_t probe;
    if(!parameter_read(0,&probe,1)){permanent_fault=1;PRINT("PARAM_IO_ERROR\r\n");}
    else { PRINT("PARAM_BYTES=");number(PARAM_BYTES);PRINT("\r\n"); }
#endif
#if SLOT_COUNT
    if(!record_scan()) { permanent_fault=1;PRINT("LOG_SCAN_ERROR\r\n"); }
    PRINT("NEXT=");number(next_seq);
#if ENABLE_LOG
    PRINT(" LOG=ON\r\n");
    uint32_t log_at=now_ms();
#else
    PRINT(" LOG=READ_ONLY\r\n");
#endif
#endif
    sample_t current={0};
#ifdef ENV_RULES
    uint8_t causes=0;
#endif /* ENV_RULES */
    uint32_t due=now_ms(),last=due,seconds=0;
    uint8_t pressed=0,muted=0,fault=permanent_fault;
    for(;;){
        uint32_t ms=now_ms();
        while((uint32_t)(ms-last)>=1000UL){++seconds;last+=1000UL;}
        uint8_t down=pressed_input();
        if(down!=pressed){
            wait_ms(18);
            if(pressed_input()==down){
                pressed=down;
#ifdef HAS_TILT
#if TILT_ZERO_KEY
                if(!pressed)tilt_request(&tilt,now_ms());
#else
                if(pressed && current.alarm)muted=!muted;
#endif
#else /* HAS_TILT */
                if(pressed && current.alarm)muted=!muted;
#endif /* HAS_TILT */
            }
        }
#ifdef HAS_TILT
        ms=now_ms();
        tilt_service(&tilt,&current,ms);
        if(!current.alarm)muted=0;
        fault=permanent_fault||((current.valid&EXPECTED_MASK)!=EXPECTED_MASK);
        ms=now_ms();
        while((uint32_t)(ms-last)>=1000UL){++seconds;last+=1000UL;}
#endif /* HAS_TILT */
        indicators(&current,pressed,muted,ms,fault);
#if (SLOT_COUNT || HAS_BANK) && HAS_UART
        int ch=receive();
#if HAS_BANK
        uint8_t line=0;
        uint16_t duty=0;
        int parsed=pca_frame(ch,ms,&line,&duty);
        if(parsed<0)PRINT("ERR FORMAT\r\n");
        if(parsed>0){
            if(bank_fault||!pca_set(line,duty)){
                permanent_fault=fault=1;
                PRINT("ERR PWM_DISABLED\r\n");
            }else{
                PRINT("ACK ");number(line);PRINT("=");number(duty);PRINT("\r\n");
            }
        }
#endif
#if SLOT_COUNT
        dump_one(ch);
#endif
#endif
        if((int32_t)(ms-due)<0)continue;
        due+=SAMPLE_MS;
        if((int32_t)(ms-due)>=0)due=ms+SAMPLE_MS;
        measure(&current);
#ifdef ENV_RULES
        causes=conditions_update(&current,causes,&muted);
        current.alarm=!!causes;
#endif /* ENV_RULES */
#ifdef HAS_TILT
        tilt_service(&tilt,&current,now_ms());
        tilt_attach(&current,&tilt);
#endif /* HAS_TILT */
        if(!current.alarm)muted=0;
        fault=permanent_fault||((current.valid & EXPECTED_MASK)!=EXPECTED_MASK);
        indicators(&current,pressed,muted,now_ms(),fault);
        PRINT("S=");number(seconds);values(&current);
#ifdef ENV_RULES
        PRINT(" CAUSE=");number(causes);
        PRINT(" MUTE=");number(muted);
#endif /* ENV_RULES */
#if HAS_KEY
        PRINT(" KEY=");number(pressed);
#endif
#if ADC_COUNT
        for(uint8_t i=0;i<ADC_COUNT;++i){
            if(adc_ok)(void)adc_read(analog_inputs[i]);
            last_adc[i]=adc_ok?adc_read(analog_inputs[i]):0xFFFFU;
            PRINT(" A");number(i);PRINT("=");
            if(last_adc[i]>ADC_MAX){PRINT("ERR");fault=1;}
            else number(last_adc[i]);
        }
#endif
#if SLOT_COUNT && ENABLE_LOG
        if(!permanent_fault && (int32_t)(ms-log_at)>=0){
            log_at+=LOG_INTERVAL_MS;
            if(current.valid!=EXPECTED_MASK)PRINT(" LOG=SKIP");
            else if(!record_append(&current,seconds)){
                permanent_fault=fault=1;
                PRINT(" LOG=FAILED");
            }else{PRINT(" SAVED=");number(next_seq-1);}
        }
#endif
        if(fault)PRINT(" FAULT");
#if HAS_BANK && HAS_UART
        if(!bank_fault)PRINT(" PWM_READY");
#endif
        PRINT("\r\n");
    }
}
