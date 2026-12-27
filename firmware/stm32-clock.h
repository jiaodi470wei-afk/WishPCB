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
