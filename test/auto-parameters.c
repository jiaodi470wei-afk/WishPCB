#ifdef NDEBUG
#undef NDEBUG
#endif
#include <assert.h>
#include <stdio.h>
#include <stdint.h>
#include <string.h>
#define ENABLE_PARAM_WRITE 1
#include "board.h"
static uint8_t mem[8192],busy,fail;
static unsigned programs;
static void wait_ms(uint16_t ms){assert(ms==1);}
static uint8_t transfer(uint8_t addr,const uint8_t *tx,uint8_t nw,uint8_t *rx,uint8_t nr){
    assert(addr==0x50);
    if(!nw){if(busy){--busy;return 0;}return 1;}
    assert(nw>=2&&!busy);
    unsigned start=tx[0]*256u+tx[1],end=start+(nr?nr:nw-2);
    assert(end<=900);
    if(nr)memcpy(rx,mem+start,nr);
    else{
        assert(start/32==(end-1)/32);
        ++programs;
        memcpy(mem+start,tx+2,nw-2);
        if(fail)mem[start]^=1;
        busy=2;
    }
    return 1;
}
#include "parameters.h"
int main(void){
    assert(!PARAM_INTERNAL&&PARAM_BYTES==900);
    uint8_t out[900],in[900];
    memset(mem,0xff,sizeof mem);
    for(unsigned i=0;i<900;i++)in[i]=(uint8_t)(i^0x5a);
    assert(!parameter_write(0,0,12)&&!parameter_read(899,out,2));
    assert(!parameter_write(65535,in,2)&&!parameter_write(1,in,900));
    assert(!parameter_read(0,out,0)&&programs==0);
    assert(parameter_write(27,in,49)&&programs==4);
    assert(parameter_read(27,out,49)&&!memcmp(in,out,49)&&mem[26]==0xff&&mem[76]==0xff);
    assert(parameter_write(27,in,49)&&programs==4);
    assert(parameter_write(0,in,900)&&mem[900]==0xff);
    assert(parameter_read(0,out,900)&&!memcmp(in,out,900));
    fail=1;
    assert(!parameter_write(20,in,31));
    puts("PASS: parameter region, alignment, bounds, page break, unchanged data, readback error");
    return 0;
}
