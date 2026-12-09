import urllib.request
import re

url = "https://kosher-latvia.sites.tab.bot/"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
html = urllib.request.urlopen(req).read().decode('utf-8')

for m in re.finditer(r'(?:href|src)=["\']([^"\']+\.(?:png|ico|svg|webmanifest))["\']', html):
    print(m.group(1))
