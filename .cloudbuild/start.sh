#!/bin/sh
set -e

start_nginx() {
  exec nginx -g 'daemon off;'
}

start_nginx
