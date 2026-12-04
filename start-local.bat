@echo off
title Local Server - Who Is It Survey
echo Starting local web server at http://localhost:5500 ...
start http://localhost:5500
python -m http.server 5500
pause
