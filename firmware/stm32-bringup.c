/* WishPCB first-article test. Independent of HAL. Run from FLASH after hardware reset.
 * Optional I2C peripherals are probed only when present in this board's generated header.
 * Register references: ST RM0360 (F030x8) and RM0008 (F103 medium density). */
#include "board.h"
#ifndef WISH_LOG_ENABLE
#define WISH_LOG_ENABLE 0
#endif
#if WISH_LOG_ENABLE && !(HAS_TMP75 && EEPROM_BYTES && LOG_INTERVAL_S)
#error Logging requires a configured temperature recorder
#endif
typedef unsigned int u32;
_Static_assert(sizeof(u32)==4 && sizeof(void*)==4,"Use an ARM embedded toolchain");
#define REG(addr) (*(volatile u32 *)(addr))
#define BIT(n) (1u<<(n))
#define RCC 0x40021000u
#define CR REG(RCC)
#define CFGR REG(RCC+0x04u)
#define APB2 REG(RCC+0x18u)
#define APB1 REG(RCC+0x1cu)
#define AHB REG(RCC+0x14u)
#define FLASH_ACR REG(0x40022000u)
#define CSR REG(0xe000e010u)
#define RVR REG(0xe000e014u)
#define CVR REG(0xe000e018u)

extern u32 _stack, _sbss, _ebss, _sidata, _sdata, _edata;
void _start(void);
static void systick(void);
static void fault(void) { for(;;) __asm__ volatile("nop"); }
__attribute__((section(".vectors"),used))
const void * const vectors[80] = { &_stack, _start, [2 ... 14] = fault, [15] = systick, [16 ... 79] = fault };
/* Watch these with the SWD debugger, even on the no-LED build. */
volatile u32 sys_hz, ticks, key_down, clock_ok, tx_error;
static void systick(void){++ticks;}

static int wait_bits(volatile u32 *port, u32 mask, u32 value) {
    for(u32 i=0;i<2000000u;i++) if((*port & mask)==value) return 1;
    return 0;
}

static u32 clocks(void) {
    /* Reset starts on HSI. Do not switch before both FLASH and bus dividers are ready. */
    FLASH_ACR=BIT(4)|FLASH_WAIT;
    (void)FLASH_ACR;
#if USE_HSE
    CR|=BIT(16);
    if(!wait_bits(&CR,BIT(17),BIT(17))) return 8000000u;
#endif
#if USE_PLL
    CFGR=(PPRE1_BITS<<8)|(USE_HSE<<16)|((PLL_MULTIPLIER-2u)<<18)
#if !F030
        |(2u<<14)  /* ADC prescaler /6 on F103 */
#endif
        ;
    CR|=BIT(24);
    if(!wait_bits(&CR,BIT(25),BIT(25))) return 8000000u;
#endif
    const u32 select=USE_PLL?2u:(USE_HSE?1u:0u);
    CFGR=(CFGR&~3u)|select;
    if(!wait_bits(&CFGR,12u,select<<2)){
        CFGR&=~3u;
        if(!wait_bits(&CFGR,12u,0)) fault();
        return 8000000u;
    }
    clock_ok=1;
    return TARGET_HZ;
}

#if F030
#define PA 0x48000000u
#define PB 0x48000400u
#define PC 0x48000800u
#define LED_BSRR REG(PC+0x18u)
#define KEY_IDR REG(PB+0x10u)
#else
#define PA 0x40010800u
#define PB 0x40010c00u
#define PC 0x40011000u
#define LED_BSRR REG(PC+0x10u)
#define KEY_IDR REG(PB+0x08u)
#endif

static void pins(void){
#if F030
    AHB|=BIT(17)|BIT(18)|BIT(19);
    (void)AHB;
#if STATUS_LED
    LED_BSRR=BIT(13);
    REG(PC)=(REG(PC)&~(3u<<26))|BIT(26);
#endif
#if USER_KEY
    REG(PB)&=~(3u<<10); /* external pull-up on PB5 */
#endif
#else
    APB2|=BIT(2)|BIT(3)|BIT(4)|(SWD_ONLY?BIT(0):0u);
    (void)APB2;
#if SWD_ONLY
    /* RM0008 MAPR.SWJ_CFG=010. Reset remap values, no read/modify of write-only bits. */
    REG(0x40010004u)=BIT(25);
#endif
#if STATUS_LED
    LED_BSRR=BIT(13);
    REG(PC+4u)=(REG(PC+4u)&~(15u<<20))|(2u<<20); /* 2 MHz, push-pull */
#endif
#if USER_KEY
    REG(PB)=(REG(PB)&~(15u<<20))|(4u<<20);
#endif
#endif
}

#if TX_USART != 0
#if TX_USART == 1
#define UART_BASE 0x40013800u
#else
#define UART_BASE 0x40004400u
#endif
#if F030
#define TX_STATUS REG(UART_BASE+0x1cu)
#define TX_DATA REG(UART_BASE+0x28u)
#else
#define TX_STATUS REG(UART_BASE)
#define TX_DATA REG(UART_BASE+4u)
#endif

static void serial(void){
#if TX_USART == 1
    APB2|=BIT(14);
    (void)APB2;
#else
    APB1|=BIT(17);
    (void)APB1;
#endif
    const u32 baud_divisor=clock_ok?TARGET_BRR:
        ((TX_USART==2 && (CFGR&(7u<<8)))?35u:69u);
#if F030
#if TX_USART == 1
    REG(PA+0x24u)=(REG(PA+0x24u)&~(15u<<4))|(1u<<4); /* PA9 AF1 */
    REG(PA)=(REG(PA)&~(3u<<18))|(2u<<18);
#else
    REG(PA+0x20u)=(REG(PA+0x20u)&~(15u<<8))|(1u<<8); /* PA2 AF1 */
    REG(PA)=(REG(PA)&~(3u<<4))|(2u<<4);
#endif
    REG(UART_BASE+0x0cu)=baud_divisor;
    REG(UART_BASE)=BIT(0)|BIT(3);
#else
#if TX_USART == 1
    REG(PA+4u)=(REG(PA+4u)&~(15u<<4))|(10u<<4);
#else
    REG(PA)=(REG(PA)&~(15u<<8))|(10u<<8);
#endif
    REG(UART_BASE+8u)=baud_divisor;
    REG(UART_BASE+0x0cu)=BIT(13)|BIT(3);
#endif
}
static void message(const char *p) {
    while(*p){
        if(!wait_bits(&TX_STATUS,BIT(7),BIT(7))){tx_error=1;return;}
        TX_DATA=(unsigned char)*p++;
    }
}
#endif

#if HAS_TMP75 || EEPROM_BYTES
#include "i2c.h"
#if WISH_LOG_ENABLE
#include "logger.h"
#endif
#if HAS_TMP75 && TX_USART
static void send_temperature(void){
    if(!temperature_ok){message("TMP75 read failed\r\n");return;}
    int temp=temp_centi_c;
    char text[]="+000.00 C\r\n";
    if(temp<0){text[0]='-';temp=-temp;}
    for(int i=1,step=10000;i<=6;i++){
        if(i==4)continue;
        while(temp>=step){temp-=step;text[i]++;}
        step=step==10000?1000:step==1000?100:step==100?10:1;
    }
    message("TMP75 ");message(text);
}
#endif
#endif

void _start(void){
    u32 *src=&_sidata;
    for(u32 *p=&_sdata;p<&_edata;p++) *p=*src++;
    for(u32 *p=&_sbss;p<&_ebss;p++) *p=0;
    sys_hz=clocks();
    pins();
#if TX_USART != 0
    serial();
#endif
    RVR=(clock_ok?TARGET_HZ:8000000u)/1000u-1u;
    CVR=0;
    CSR=BIT(2)|BIT(1)|1u; /* 1 ms interrupt, including during serial and I2C. */
#if HAS_TMP75 || EEPROM_BYTES
    bus_pins();
#endif
#if EEPROM_BYTES
    unsigned char first;
    eeprom_ok=eeprom_read(0,&first,1);
#endif
#if WISH_LOG_ENABLE
    if(eeprom_ok&&!log_scan())log_errors++;
    u32 next_sample=1;
#endif
    u32 last=0;
#if WISH_LOG_ENABLE
    u32 seconds=0;
#endif
    for(;;){
        const u32 now=ticks;
#if USER_KEY
        key_down=(KEY_IDR&BIT(5))?0u:1u;
#endif
#if STATUS_LED
        LED_BSRR=key_down||(now&512u)?BIT(29):BIT(13);
#endif
        if(now-last<1000u)continue;
        /* A slow boot scan must not create fictitious historical samples. */
        do{
            last+=1000u;
#if WISH_LOG_ENABLE
            seconds++;
#endif
        }while(now-last>=1000u);
#if HAS_TMP75
        unsigned char temp[2];
        temperature_ok=read_tmp75(temp);
#if WISH_LOG_ENABLE
        if((int)(seconds-next_sample)>=0){
            if(temperature_ok&&clock_ok&&log_ready)(void)log_append(seconds,temp);
            next_sample=seconds+LOG_INTERVAL_S;
        }
#endif
#endif
#if TX_USART != 0
        message("WishPCB " MCU_NAME " ");
        message(clock_ok?"clock ok":"clock fallback HSI");
        message(key_down?" key pressed\r\n":"\r\n");
#if HAS_TMP75
        send_temperature();
#endif
#if EEPROM_BYTES
        message(eeprom_ok?"EEPROM read ok\r\n":"EEPROM read failed\r\n");
#endif
#if WISH_LOG_ENABLE
        message(log_ready&&clock_ok?"Log enabled\r\n":"Log blocked\r\n");
#endif
#endif
    }
}
