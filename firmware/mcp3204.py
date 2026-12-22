# Injected in instruments that use the PDIP-14 MCP3204-CI/P.
# Microchip DS21298E, fig 6-1: five leading zeros and a single-ended conversion.
class MCP3204Channel:
    def __init__(self, spi, select, miso, channel):
        if not 0 <= channel < 4:
            raise ValueError("MCP3204 channel")
        self.spi = spi
        self.select = select
        self.miso = miso
        self.tx = bytes((6, channel << 6, 0))
        self.rx = bytearray(3)

    def read_mv(self):
        # R7 pulls MISO high while CS is inactive. A missing ADC leaves the
        # null bit high. These tests cannot detect an open analog terminal.
        time.sleep_us(10)
        if not self.miso.value():
            raise OSError("MCP3204 MISO stuck low")
        start = time.ticks_us()
        try:
            self.select.value(0)
            self.spi.write_readinto(self.tx, self.rx)
        finally:
            self.select.value(1)
        if time.ticks_diff(time.ticks_us(), start) > 1100:
            raise OSError("MCP3204 conversion too slow")
        if self.rx[1] & 0x10:
            raise OSError("MCP3204 missing null bit")
        code = ((self.rx[1] & 15) << 8) | self.rx[2]
        return code * (VREF_MV / 4096.0)


def init_analog(cfg):
    from machine import Pin, SoftSPI
    pins = cfg["pins"]
    # Configure CS before driving the shared boot TX pin as MOSI.
    select = Pin(pins["SPI_CS"], Pin.OUT, value=1)
    miso = Pin(pins["SPI_MISO"], Pin.IN)
    spi = SoftSPI(baudrate=100000, polarity=0, phase=0, bits=8,
                  sck=Pin(pins["SPI_CLK"]), mosi=Pin(pins["SPI_MOSI"]), miso=miso)
    return [MCP3204Channel(spi, select, miso, i) for i in range(len(cfg["dividers"]))]
