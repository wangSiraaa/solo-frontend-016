#!/bin/bash
cd /workspace
export LD_LIBRARY_PATH=/workspace/vendor/chromelibs
exec node src/server.js
