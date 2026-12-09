import urllib.request
import re

url = "https://kosher-latvia.sites.tab.bot/"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
html = urllib.request.urlopen(req).read().decode('utf-8')

print("=== HEAD TAGS ===")
for m in re.finditer(r'<link[^>]+>', html, re.I):
    print(m.group(0))

for m in re.finditer(r'<meta[^>]+>', html, re.I):
    print(m.group(0))
