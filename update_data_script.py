import json, datetime

with open('kosher-latvia/data.js', 'r', encoding='utf-8') as f:
    content = f.read()

# Extract json
prefix = 'window.KOSHER_DATA = '
assert content.startswith(prefix)
js_json = content[len(prefix):].rstrip(';\r\n')
data = json.loads(js_json)

today = datetime.date.today().isoformat()
data['updated'] = today

# 1. Remove p763, archive p420
new_products = []
for p in data.get('products', []):
    if p.get('id') == 'p763':
        continue
    if p.get('id') == 'p420':
        p['archivedAt'] = today
        p['archivedReason'] = 'admin'
    new_products.append(p)

data['products'] = new_products

new_js = prefix + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';'
with open('kosher-latvia/data.js', 'w', encoding='utf-8') as f:
    f.write(new_js)

print('Updated data.js successfully, today is', today)
