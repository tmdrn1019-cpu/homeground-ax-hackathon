from backend.main import app
import sys,json
from pathlib import Path
schema=app.openapi()
snapshot=Path('../../contracts/openapi.json')
s=json.dumps(schema,ensure_ascii=False,sort_keys=True,indent=2)+'\n'
if '--write' in sys.argv:snapshot.write_text(s,encoding='utf-8')
assert snapshot.read_text(encoding='utf-8')==s,'API changed. Review diff and run python check.py --write'
ops={method.upper()+' '+p.removeprefix('/api') for p,methods in schema['paths'].items() for method in methods}
screens=json.loads(Path('../../contracts/screens.json').read_text(encoding='utf-8'))
assert [item['id'] for item in screens]==['S%02d'%i for i in range(1,58)]
for item in screens:
    assert set(item['api'])<=ops,item
    assert all(1<=j<=57 for j in item['next']),item
print('OK',len(screens),'screens',len(ops),'operations including health')
