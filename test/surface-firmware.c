/* Include the exported application. Stub only the MCU and the I2C bus. */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#define main embedded_main
#include "main.c"
#undef main

static void edge_cases(void){
    Features f={.knobs=3,.keys=1,.contacts=1,.scenes=1,.hold=1500,.pickup=1,.channel=2,
        .master=1,.fade=1,.din=1,.music=1};
    Panel p={0};
    sample(&p,&f,0,65535,1);
    sample(&p,&f,0,4000,0);
    assert(!p.changed&&p.target.value[0]==4000);
    assert(cc_index(&f,0)==20&&cc_index(&f,1)==7&&cc_index(&f,2)==8);
    assert(external_channel(&f,1)&&!external_channel(&f,2));
    assert(channel_cc(&f,0)==80&&channel_cc(&f,1)==102);
    for(unsigned i=0;i<=127;++i)assert(quantize(expand7((uint8_t)i))==i);
    Midi m={0};
    const uint8_t data[]={0xb0,20,8,0xb1,20,0xf8,30,80,127,0xf0,20,111,0xf7,20,90};
    for(unsigned i=0;i<sizeof data;i++)midi_read(&m,&p,&f,data[i]);
    assert(p.target.value[0]==expand7(30)&&p.target.toggles==1&&p.pickup==1&&!p.changed&&!p.toggle_edges);
    sample(&p,&f,0,3700,0);
    assert(p.target.value[0]==expand7(30)&&p.pickup==1);
    for(unsigned i=0;i<32&&p.pickup;i++)sample(&p,&f,0,100,0);
    assert(!p.pickup&&!p.changed&&p.target.value[0]==expand7(30));
    sample(&p,&f,0,100,0);
    assert(p.changed&&p.target.value[0]<expand7(30));
    assert(set_control(&p,&f,20,quantize(p.target.value[0]))&&!p.changed&&!p.pickup);
    arm_value(&p,&f,1,15);sample(&p,&f,1,0,1);arm_value(&p,&f,1,15);sample(&p,&f,1,0,0);
    assert(p.target.value[1]==15);
    Button b={0};
    assert(!button_update(&b,1,0)&&!button_update(&b,0,3)&&!button_update(&b,1,8));
    assert(!button_update(&b,1,25)&&button_update(&b,1,26)==1&&!button_update(&b,1,145));
    assert(!button_update(&b,0,150)&&button_update(&b,0,168)==-1);
    press(&p,&f,1,1,90);
    assert(state_bits(&f,&p)==3&&!set_control(&p,&f,81,0));
    assert(command("D 2 0",&p,&f)==INVALID&&state_bits(&f,&p)==3);
    const uint32_t start=UINT32_MAX-8;
    assert(gesture(&p,&f,0,1,1,start)==IDLE);
    assert(gesture(&p,&f,0,0,1,start+1499)==IDLE);
    assert(gesture(&p,&f,0,0,1,start+1500)==STORE);
    assert(gesture(&p,&f,0,0,1,start+1700)==IDLE&&gesture(&p,&f,0,-1,0,start+1710)==IDLE);
    assert(gesture(&p,&f,0,1,1,2000)==IDLE&&gesture(&p,&f,0,-1,0,2018)==RESTORE);
    Line line={0};
    assert(command("A 1 4095",&p,&f)==UPDATED&&p.target.value[0]==4095);
    const char *invalid[]={"A 1 4096","A 0 20","A 4 7","A 1 -8","D 1 2","? ","A 2 3x","A 1 999999999999999999"};
    for(unsigned i=0;i<sizeof(invalid)/sizeof(*invalid);i++)assert(command(invalid[i],&p,&f)==INVALID);
    for(unsigned i=0;i<64;i++)serial_read(&line,&p,&f,'A');
    assert(serial_read(&line,&p,&f,'\r')==INVALID&&p.target.value[0]==4095);
    assert(serial_read(&line,&p,&f,'?')==PENDING&&serial_read(&line,&p,&f,'\n')==QUERY);
    uint8_t raw[64];
    pack_scene(raw,&p.target,0,65535,1);pack_scene(raw+32,&p.target,0,0,1);
    assert(current_page(raw,0,1)==1&&current_page(raw,1,1)<0&&current_page(raw,0,2)<0);
    raw[38]^=64;
    assert(current_page(raw,0,1)==0);
}

#if HOST_LINK
static void input_byte(uint8_t v){
    SERIAL_FLAGS(US1)=BIT(5)|BIT(7);
    REG(US1+(F030?0x24u:4u))=v;
    serial_irq();
}
#endif

static void logic_modes(void){
    Panel p={0};
    Features f={.keys=4,.logic=4,.lights=4,.mode=FIRST};
    press(&p,&f,2,1,0);press(&p,&f,0,1,0);
    assert(state_bits(&f,&p)==4&&command("D 1 0",&p,&f)==INVALID);
    f.mode=RADIO;
    press(&p,&f,1,1,8);press(&p,&f,1,-1,10);
    assert(state_bits(&f,&p)==2);
    f.mode=MOMENTARY;
    press(&p,&f,1,-1,20);
    assert(state_bits(&f,&p)==0);
    f.mode=PULSE;f.pulse=200;
    press(&p,&f,3,1,UINT32_MAX-49);
    expire_pulses(&p,&f,149);assert(state_bits(&f,&p)==8);
    expire_pulses(&p,&f,150);assert(!state_bits(&f,&p));
    press(&p,&f,1,1,200);press(&p,&f,1,-1,220);press(&p,&f,1,1,350);
    expire_pulses(&p,&f,549);assert(state_bits(&f,&p)==2);
    expire_pulses(&p,&f,550);assert(!state_bits(&f,&p));
    press(&p,&f,2,1,600);press(&p,&f,3,1,650);
    expire_pulses(&p,&f,799);assert(state_bits(&f,&p)==12);
    expire_pulses(&p,&f,800);assert(state_bits(&f,&p)==8);
    expire_pulses(&p,&f,850);assert(!state_bits(&f,&p));
    p=(Panel){0};
    f=(Features){.analog_in=3,.knobs=1,.logic=3,.window=1,.low_mv=1100,.high_mv=2200};
    sample(&p,&f,0,0,1);sample(&p,&f,1,1365,1);sample(&p,&f,2,2730,1);sample(&p,&f,3,4000,1);
    assert(state_bits(&f,&p)==3&&command("D 1 0",&p,&f)==INVALID);
    p.valid_inputs&=(uint16_t)~BIT(1);assert(state_bits(&f,&p)==2);
}
static void output_commands(void){
    Panel p={0};
    Features f={.contacts=8,.lights=8,.logic=8,.analog_out=4,.independent=1,.idle_ms=500,.serial=1};
    const uint32_t start=UINT32_MAX-230u;
    assert(!output_bits(&f,&p));
    assert(command("K",&p,&f)==INVALID);
    press(&p,&f,1,1,10);press(&p,&f,6,1,15);
    assert(state_bits(&f,&p)==66&&!output_bits(&f,&p));
    track_command(command("A 4 4095",&p,&f),&p,&f,start);
    track_command(command("D 8 1",&p,&f),&p,&f,start);
    assert(output_bits(&f,&p)==128&&p.target.value[3]==4095&&state_bits(&f,&p)==66);
    assert(command("D 9 1",&p,&f)==INVALID&&command("D 1 2",&p,&f)==INVALID);
    assert(!expire_commands(&p,&f,start+480u));
    track_command(command("K",&p,&f),&p,&f,start+480u);
    track_command(command("?",&p,&f),&p,&f,start+810u);
    track_command(command("D 0 0",&p,&f),&p,&f,start+910u);
    assert(!expire_commands(&p,&f,start+979u)&&output_bits(&f,&p)==128);
    assert(expire_commands(&p,&f,start+980u)&&!output_bits(&f,&p));
    assert(!p.target.value[3]&&p.expired&&state_bits(&f,&p)==66);
    assert(command("K",&p,&f)==INVALID);
    track_command(command("D 1 1",&p,&f),&p,&f,start+1111u);
    assert(!p.expired&&output_bits(&f,&p)==1&&!p.target.value[3]);
}
static void exercise(void){
    const Features *f=&config;
#if LOCAL_BUS
    memset(register_file,255,sizeof register_file);
    memset(pages,255,sizeof pages);
#endif
    for(unsigned i=0;i<channels(f);i++)analog[analog_channel[i]]=(uint16_t)(i*345+512);
    initialise();
    assert(expander_count<=2);
    scan_inputs(0,1);
    update_outputs(0);
    assert(!io_error&&!surface.changed&&!surface.toggle_edges);
    for(unsigned i=0;i<channels(f);i++){
        assert(modes[analog_pins[i]]==ANALOG);
        assert(surface.physical[i]==i*345+512);
        if(i<f->knobs)assert(surface.target.value[i]==surface.physical[i]);
    }
    for(unsigned i=0;i<config.logic;i++)assert(!!pins[logic_pin[i]]==!!(state_bits(f,&surface)&BIT(i)));
#if INSTRUMENT_USART
    assert(modes[EXT_PIN]==ALT&&SERIAL_CTL(EXT_PORT)&BIT(3));
    assert(REG(EXT_PORT+(F030?12u:8u))==F_CPU/31250u);
    SERIAL_FLAGS(EXT_PORT)=BIT(7);
#endif
#if HOST_LINK
    assert(SERIAL_CTL(US1)&BIT(5));
    assert(REG(0xe000e100u+(RX_VECTOR/32u)*4u)==BIT(RX_VECTOR%32u));
#if SERIAL_CONSOLE
    input_byte('?');input_byte('\n');poll_commands();
    assert(request_snapshot);
    if(f->independent){
        const char *c="D 1 1\r\n";
        while(*c)input_byte((uint8_t)*c++);
        poll_commands();
        update_outputs(now_ms());
        assert(pins[logic_pin[0]]&&!state_bits(f,&surface));
        if(f->idle_ms){
            fake_now=f->idle_ms;
            scan_inputs(fake_now,0);update_outputs(fake_now);
            assert(!pins[logic_pin[0]]&&surface.expired);
        }
    }
    if(setpoint_count){
        const char *c="A 1 1234\r\n";
        while(*c)input_byte((uint8_t)*c++);
        poll_commands();
        assert(surface.target.value[0]==1234);
    }
#else
    if(f->knobs){
        input_byte((uint8_t)(0xaf+f->channel));input_byte(cc_index(f,0));input_byte(0xfa);input_byte(119);
        poll_commands();assert(surface.target.value[0]==expand7(119)&&!surface.changed);
    }
#endif
    for(unsigned i=0;i<520;i++)input_byte('9');
    assert(lost_rx);poll_commands();assert(!lost_rx&&(io_error&32));
    io_error=0;
#endif
#if LOCAL_BUS
    for(unsigned i=0;i<expander_count;i++){
        assert(online[i]&&from_le(register_file[i]+6)==inputs[i]);
        assert(from_le(register_file[i]+2)==level[i]);
    }
    if(f->analog_out){
        surface.target.value[0]=0xabc;
        update_outputs(1);
        assert(dac[0]==10&&dac[1]==188&&!io_error);
        for(unsigned j=f->analog_out*2;j<8;j++)assert(dac[j]==0);
    }
    if(f->scenes){
        unsigned k=f->scenes-1;
        assert(!scene_io(&surface,f,k,RESTORE,load_page,store_page));
        surface.target.value[0]=2222;
        assert(scene_io(&surface,f,k,STORE,load_page,store_page));
        surface.target.value[0]=1111;
        torn=1;
        assert(!scene_io(&surface,f,k,STORE,load_page,store_page));
        torn=0;
        assert(scene_io(&surface,f,k,RESTORE,load_page,store_page)&&surface.target.value[0]==2222);
        surface.target.value[0]=100;
        assert(scene_io(&surface,f,k,STORE,load_page,store_page));
        fail_read=1;
        assert(!scene_io(&surface,f,k,STORE,load_page,store_page));
        fail_read=0;
        assert(scene_io(&surface,f,k,RESTORE,load_page,store_page)&&surface.target.value[0]==100);
        if(f->knobs&&f->pickup)assert(surface.pickup&1);
    }
#endif
    send_changes(200);
    assert(!tx_error&&!surface.changed&&!surface.toggle_edges);
    for(unsigned i=0;i<f->keys+f->contacts;i++){
        uint8_t pin=button_pin[i];
        const uint32_t ms=300u+100*i;
        scan_inputs(ms-1,0);
        uint32_t prev=state_bits(f,&surface);
        if(f->mode==PULSE){
            for(unsigned j=0;j<i&&j<f->keys;j++)
                assert(!!(prev&BIT(j))==(ms-1-(320u+j*100u)<f->pulse));
        }
        if(pin<48)pins[pin]=0;
#if LOCAL_BUS
        else register_file[bank_id(pin)][(pin>>3)&1]&=(uint8_t)~BIT(pin&7);
#endif
        scan_inputs(ms,0);scan_inputs(ms+5,0);
        assert(((state_bits(f,&surface)^prev)&(f->mode==PULSE?BIT(i):UINT32_MAX))==0);
        scan_inputs(ms+20,0);update_outputs(ms+20);
        const uint32_t expected=i>=f->keys?prev|BIT(i):f->mode==FIRST?(prev?prev:BIT(i)):
            f->mode==RADIO?BIT(i):f->mode==TOGGLE?prev^BIT(i):prev|BIT(i);
        if(f->mode==PULSE&&i<f->keys){
            for(unsigned j=0;j<=i;j++)
                assert(!!(state_bits(f,&surface)&BIT(j))==((i-j)*100u<f->pulse));
        }else assert(state_bits(f,&surface)==expected);
        if(i<f->logic)assert(!!pins[logic_pin[i]]==!!(output_bits(f,&surface)&BIT(i)));
        if(i<f->lights){
            const uint8_t p=light_pin[i];
            int high=p<48?pins[p]:!!(level[bank_id(p)]&BIT(p&15));
            assert(high==!(state_bits(f,&surface)&BIT(i)));
        }
        if(pin<48)pins[pin]=1;
#if LOCAL_BUS
        else register_file[bank_id(pin)][(pin>>3)&1]|=(uint8_t)BIT(pin&7);
#endif
        scan_inputs(ms+24,0);scan_inputs(ms+44,0);
        if(f->mode!=PULSE)assert(state_bits(f,&surface)==(i>=f->keys?prev:f->mode==MOMENTARY?expected&~BIT(i):expected));
    }
#if LOCAL_BUS
    if(expander_count){
        unplugged=1;
        scan_inputs(4000,0);assert(io_error&2u);
        unplugged=0;
        scan_inputs(4010,0);assert(!io_error);
    }
#endif
}
int main(void){
    edge_cases();
    logic_modes();
    output_commands();
    exercise();
    puts("surface checks OK");
    return 0;
}
