#pragma once
/* Byte-addressable calibration area. The test app reads one byte only.
 * Reads and writes are synchronous. Never call from an interrupt. Store
 * structs in a versioned format with application-specific validity checks. */
#include <stdint.h>
#if PARAM_INTERNAL
#include <avr/eeprom.h>
_Static_assert(PARAM_BYTES<=E2END+1UL,"Requested parameter area exceeds EEPROM");
#elif SLOT_COUNT
#error Calibration and environmental records must not share the same EEPROM
#endif

static inline uint8_t parameter_read(uint16_t offset,uint8_t *value,uint16_t size){
    if(!value || !size || (uint32_t)offset+size>PARAM_BYTES)return 0;
#if PARAM_INTERNAL
    eeprom_read_block(value,(const void *)(uintptr_t)offset,size);
#else
    while(size){
        const uint8_t n=size>16?16:(uint8_t)size;
        uint8_t addr[2]={(uint8_t)(offset>>8),(uint8_t)offset};
        if(!transfer(0x50,addr,2,value,n))return 0;
        size-=n;offset+=n;value+=n;
    }
#endif
    return 1;
}
#if ENABLE_PARAM_WRITE
/* The caller must explicitly enable and call this routine. It neither issues
 * a full erase nor writes outside the requested region. A power interruption
 * can still leave a partial update. Use a journal for atomic changes. */
static inline uint8_t parameter_write(uint16_t offset,const uint8_t *value,uint16_t size){
    if(!value || !size || (uint32_t)offset+size>PARAM_BYTES)return 0;
    while(size){
        /* All stocked external parts have 32, 64 or 128-byte pages. */
        uint8_t n=(uint8_t)(16-(offset&15));
        if(n>size)n=(uint8_t)size;
        uint8_t data[16],same=1;
        if(!parameter_read(offset,data,n))return 0;
        for(uint8_t i=0;i<n;++i)if(data[i]!=value[i])same=0;
        if(!same){
#if PARAM_INTERNAL
            eeprom_update_block(value,(void *)(uintptr_t)offset,n);
            eeprom_busy_wait();
#else
            uint8_t tx[18]={(uint8_t)(offset>>8),(uint8_t)offset};
            for(uint8_t i=0;i<n;++i)tx[i+2]=value[i];
            if(!transfer(0x50,tx,2+n,0,0))return 0;
            uint8_t ready=0;
            for(uint8_t i=0;i<12&&!ready;++i){
                wait_ms(1);
                ready=transfer(0x50,0,0,0,0);
            }
            if(!ready)return 0;
#endif
            if(!parameter_read(offset,data,n))return 0;
            for(uint8_t i=0;i<n;++i)if(data[i]!=value[i])return 0;
        }
        size-=n;offset+=n;value+=n;
    }
    return 1;
}
#endif
