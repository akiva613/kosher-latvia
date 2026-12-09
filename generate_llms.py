import json

with open('data.js', 'r', encoding='utf-8') as f:
    text = f.read()

data = json.loads(text[text.index('{'):].rstrip(';\r\n'))
products = [p for p in data.get('products', []) if not p.get('archivedAt')]
stores = data.get('stores', [])

llm_lines = [
    "# Kosher Latvia / Chabad Riga Kosher Guide",
    "",
    "> Official Kosher food guide for Riga and Latvia, published by Chabad Lubavitch Latvia (Chabad Riga).",
    "",
    "## About",
    "This site provides a comprehensive, searchable list of kosher food products available in supermarkets across Riga and Latvia, as well as products sold at the physical Kosher Store.",
    "Languages supported: Hebrew (he), English (en), Russian (ru).",
    "",
    "## Locations & Contact",
    "- **Chabad Lubavitch Latvia / Chabad Riga**: Riga, Latvia.",
    "- **The Kosher Store**: Dzirnavu iela 29, Rīga, LV-1010, Latvia (specialized kosher food, religious items, gifts, and household goods).",
    "",
    "## Categories",
]

for cat in data.get('categories', []):
    name = cat.get('he') or cat.get('en') or cat.get('id')
    llm_lines.append(f"- {cat.get('id')}: {name}")

llm_lines.extend([
    "",
    "## Main Stores",
])

for st in stores:
    llm_lines.append(f"- **{st.get('name')}** (HE: {st.get('he')}, RU: {st.get('ru')})")

llm_lines.extend([
    "",
    "## Active Products",
])

for p in products:
    name_he = (p.get('he') or {}).get('name', '')
    name_en = (p.get('en') or {}).get('name', '')
    name_ru = (p.get('ru') or {}).get('name', '')
    brand = p.get('brand', '')
    stores_list = ', '.join(p.get('stores', []))
    syms = ', '.join(p.get('symbols', []))
    nat = 'Natural' if p.get('natural') else 'Supervised'
    llm_lines.append(f"- [{p.get('id')}] **{brand}** | {name_he} | {name_en} | {name_ru} | Stores: {stores_list} | Symbols: {syms} | {nat}")

with open('llms.txt', 'w', encoding='utf-8') as f:
    f.write('\n'.join(llm_lines))

print('Generated llms.txt with', len(products), 'products.')
