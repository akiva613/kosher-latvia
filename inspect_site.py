import urllib.request
import re
import json

url = "https://kosher-latvia.sites.tab.bot/"
req = urllib.request.urlopen(url)
html = req.read().decode('utf-8')

print("--- ALL LINKS ---")
for m in re.finditer(r'href=["\']([^"\']+)["\']', html):
    print(m.group(1))

for m in re.finditer(r'src=["\']([^"\']+)["\']', html):
    print(m.group(1))
