#pragma once
static uint8_t pages[8192],dac[8],register_file[2][8],vref_selected,unplugged;
static int torn,fail_read;
static void bus_ready(void){}
static uint8_t transfer(uint8_t address,const uint8_t *tx,uint8_t nw,uint8_t *rx,uint8_t nr){
    if(address==0x50){
        if(!nw)return 1;
        assert(tx&&(nw==2||nw==34));
        uint16_t a=(uint16_t)(tx[0]*256u+tx[1]);
        assert((a&31)==0&&a+32u<=sizeof pages);
        if(nw==2){
            assert(nr==32&&rx);
            if(fail_read)return 0;
            memcpy(rx,pages+a,32);
        }else memcpy(pages+a,tx+2,torn?11:32);
        return 1;
    }
    if(address==0x60){
        assert(nw==1||nw==8);
        if(nw==1){assert(tx[0]==0x80);vref_selected=1;}
        else {assert(vref_selected);memcpy(dac,tx,8);}
        return 1;
    }
    assert(address==32||address==33);
    if(unplugged)return 0;
    uint8_t *block=register_file[address-32];
    if(nr){assert(nr==2&&nw==1&&tx[0]==0);memcpy(rx,block,2);}
    else {assert(nw==3&&tx[0]<=6);memcpy(block+tx[0],tx+1,2);}
    return 1;
}
