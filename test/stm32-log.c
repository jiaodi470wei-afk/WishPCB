/* Host-side EEPROM fault injection. Compile the firmware's actual record code
 * with a byte array in place of the two I2C transactions. No device access. */
typedef unsigned int u32;
static unsigned char storage[EEPROM_BYTES];
static int fail_read,fail_write,wrong_data;
static u32 attempts;
static int eeprom_read(u32 address,unsigned char *dest,u32 length){
    if(fail_read || address+length>EEPROM_BYTES)return 0;
    for(u32 i=0;i<length;i++)dest[i]=storage[address+i];
    if(wrong_data)dest[0]^=1;
    return 1;
}
static int eeprom_write16(u32 address,const unsigned char *src){
    attempts++;
    if(fail_write || address%16 || address+16>EEPROM_BYTES)return 0;
    for(u32 i=0;i<16;i++)storage[address+i]=src[i];
    return 1;
}
#include "../firmware/stm32-log.h"

#define CHECK(expr) do{if(!(expr))return __LINE__;}while(0)
static void erase(void){for(u32 i=0;i<EEPROM_BYTES;i++)storage[i]=0xffu;}
unsigned char *dump(void){return storage;}
int simulate(void){
    const unsigned char warm[]={0x19,0x80},cold[]={0xfb,0x80};
    erase();
    CHECK(log_scan()&&log_next==0&&attempts==0);
    CHECK(log_append(1,warm)&&log_append(301,cold));
    CHECK(log_scan()&&log_next==2);
    /* The newest record was torn after the header. Keep the older sample. */
    storage[16+12]^=1;
    CHECK(log_scan()&&log_next==1);
    CHECK(log_append(5,cold)&&log_next==2);
    fail_write=1;
    CHECK(!log_append(12,warm)&&!log_ready&&log_errors==1);
    fail_write=0;
    CHECK(log_scan()&&log_next==2);
    wrong_data=1;
    CHECK(!log_append(20,warm)&&!log_ready&&log_errors==2);
    wrong_data=0;
    fail_read=1;
    CHECK(!log_scan()&&!log_ready);
    fail_read=0;
    CHECK(log_scan()&&log_next==3);
    storage[50]='?';
    const u32 before=attempts;
    CHECK(!log_scan()&&!log_append(31,cold)&&attempts==before);
    erase();
    CHECK(log_scan());
    log_next=0xfffffffeu;
    CHECK(log_append(1,warm)&&log_append(2,warm)&&log_append(3,warm));
    CHECK(log_scan()&&log_next==1);
    erase();
    CHECK(log_scan());
    for(u32 i=0;i<LOG_SLOTS+3u;i++)CHECK(log_append(3+i*300u,i%2?cold:warm));
    CHECK(log_scan()&&log_next==LOG_SLOTS+3u);
    CHECK(get32(storage+4)==LOG_SLOTS&&get32(storage+16*3+4)==3);
    return 0;
}
