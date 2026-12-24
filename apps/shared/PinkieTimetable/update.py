#!/usr/bin/env python3
"""Rebuild assets/kebiao/ from a checkout of github.com/ShiGuangSchedule/shiguang_warehouse (MIT).

    python3 update.py <checkout>

Review the diff before committing: these scripts run inside the page where the user signed in to school.
"""
import json
import pathlib
import subprocess
import sys

import yaml

HERE = pathlib.Path(__file__).parent / 'assets/kebiao'
# A demo page and an empty slot for script authors; nothing a student can use.
SKIP = {'GENERAL_TOOL_01', 'GENERAL_TOOL_02'}


def text(path):
    body = path.read_text(encoding='utf-8-sig').replace('\r\n', '\n').replace('\r', '\n')
    return body.rstrip() + '\n'


def main(source):
    commit = subprocess.run(['git', '-C', str(source), 'rev-parse', 'HEAD'], capture_output=True, text=True, check=True).stdout.strip()
    scripts = HERE / 'scripts'
    scripts.mkdir(parents=True, exist_ok=True)
    for old in scripts.glob('*.js'):
        old.unlink()
    schools = []
    for school in yaml.safe_load(text(source / 'index/root_index.yaml'))['schools']:
        folder = source / 'resources' / school['resource_folder']
        if not (folder / 'adapters.yaml').is_file():
            print('no adapters:', school['id'])
            continue
        adapters = []
        for adapter in yaml.safe_load(text(folder / 'adapters.yaml'))['adapters'] or []:
            script = folder / str(adapter['asset_js_path'])
            if adapter['adapter_id'] in SKIP or not script.is_file():
                print('skipped:', school['id'], adapter['adapter_id'])
                continue
            name = f"{school['resource_folder']}-{script.name}"
            (scripts / name).write_text(text(script), encoding='utf-8', newline='\n')
            adapters.append({
                'name': str(adapter['adapter_name']).strip(),
                'script': name,
                'url': (adapter.get('import_url') or '').strip(),
                'note': (adapter.get('description') or '').strip(),
                'by': str(adapter.get('maintainer') or '').strip(),
            })
        if adapters:
            schools.append({'id': school['id'], 'name': school['name'].strip(), 'initial': school['initial'].strip().upper(), 'adapters': adapters})
    index = {'source': 'https://github.com/ShiGuangSchedule/shiguang_warehouse', 'commit': commit, 'schools': schools}
    (HERE / 'schools.json').write_text(json.dumps(index, ensure_ascii=False, indent=1) + '\n', encoding='utf-8', newline='\n')
    print(len(schools), 'schools,', sum(len(s['adapters']) for s in schools), 'adapters')


main(pathlib.Path(sys.argv[1]))
