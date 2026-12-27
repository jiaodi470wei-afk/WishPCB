#pragma once
/* External EEPROM only. Each 16-byte entry stays inside one 32/64/128 B page. */
static uint32_t next_seq;
static uint16_t next_slot;
static uint8_t record_read(uint16_t slot,uint8_t *b) {
    uint16_t addr=slot*16U;
    uint8_t req[2]={(uint8_t)(addr>>8),(uint8_t)addr};
    return transfer(0x50,req,2,b,16);
}
static uint8_t record_scan(void) {
    uint8_t buf[16],found=0;
    sample_t value;
    next_slot=0;next_seq=1;
    for(uint16_t i=0;i<SLOT_COUNT;i++){
        if(!record_read(i,buf))return 0;
        if(!record_decode(buf,&value)) {
            uint8_t erased=1;
            for(uint8_t j=0;j<16;j++)if(buf[j]!=0xff)erased=0;
            /* Only skip blank or torn WishPCB records. A different layout
               may contain calibration data belonging to the user. */
            if(!erased && (buf[14]&0xf0)!=0xa0)return 0;
            continue;
        }
        uint32_t seq=load32(buf);
        if(!found || (int32_t)(seq+1-next_seq)>0) {
            next_seq=seq+1;
            next_slot=(i+1==SLOT_COUNT)?0:i+1;
            found=1;
        }
    }
    return 1;
}
#if ENABLE_LOG
static uint8_t record_append(const sample_t *v,uint32_t seconds) {
    uint8_t tx[18],b[16];
    uint16_t addr=next_slot*16U;
    tx[0]=(uint8_t)(addr>>8);tx[1]=(uint8_t)addr;
    record_encode(tx+2,v,next_seq,seconds);
    if(!transfer(0x50,tx,sizeof tx,0,0))return 0;
    for(uint8_t i=0;i<12;++i) {
        wait_ms(1);
        if(!transfer(0x50,0,0,0,0))continue;
        if(!record_read(next_slot,b))return 0;
        for(uint8_t j=0;j<16;j++)if(b[j]!=tx[j+2])return 0;
        ++next_seq;
        if(++next_slot==SLOT_COUNT)next_slot=0;
        return 1;
    }
    return 0;
}
#endif
