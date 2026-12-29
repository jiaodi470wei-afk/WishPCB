@echo off
setlocal
cd /d "%~dp0"
if not defined WISH_WCH_BIN if exist ".scratch\auto\tools\wch\riscv-wch-gcc\bin\riscv32-wch-elf-gcc.exe" set "WISH_WCH_BIN=%CD%\.scratch\auto\tools\wch\riscv-wch-gcc\bin"
if not defined WISH_AVR_BIN if exist ".scratch\auto\tools\avr\avr\bin\avr-gcc.exe" set "WISH_AVR_BIN=%CD%\.scratch\auto\tools\avr\avr\bin"
if not defined WISH_ARM_BIN if exist ".scratch\auto\tools\arm\bin\arm-none-eabi-gcc.exe" set "WISH_ARM_BIN=%CD%\.scratch\auto\tools\arm\bin"
node src/launch.mjs --new --eda
if errorlevel 1 pause
