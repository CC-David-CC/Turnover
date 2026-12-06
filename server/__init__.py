"""Signed operations for a turnover bound to an existing Field Service assignment."""

import base64
import json
import re
from uuid import UUID

from webos_storage.policy import Denied, exact, integer, parts

MAX_PHOTO = 16 * 1024 * 1024


def key(value):
    try:
        if isinstance(value, str) and str(UUID(value)) == value:
            return value
    except ValueError:
        pass
    raise Denied('Expected an immutable identifier')


def label(value, limit, required=True):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()) or '\x00' in value:
        raise Denied('Invalid turnover field')
    return value


def edition(project, value):
    if not isinstance(value, str) or not value.startswith(project + '.') or not value[37:].isascii() or not value[37:].isdigit() or len(value) > 56:
        raise Denied('Expected a saved project revision')
    return value


def picture_bytes(encoded, mime):
    if not isinstance(encoded, str) or len(encoded) > 4 * ((MAX_PHOTO + 2) // 3):
        raise Denied('Choose a photo of at most 16 MiB')
    try:
        data = base64.b64decode(encoded, validate=True)
    except ValueError:
        raise Denied('Invalid photo encoding') from None
    is_image = ((mime == 'image/jpeg' and data[:3] == b'\xff\xd8\xff')
                or (mime == 'image/png' and data.startswith(b'\x89PNG\r\n\x1a\n'))
                or (mime == 'image/webp' and data[:4] == b'RIFF' and data[8:12] == b'WEBP'))
    if not is_image or len(data) > MAX_PHOTO:
        raise Denied('Choose a JPEG, PNG or WebP photo of at most 16 MiB')
    return data


def mutation(request):
    cmd = request['command']
    if not isinstance(cmd, dict):
        raise Denied('Expected a turnover command')
    action = cmd.get('action')
    data = None
    if action == 'photo':
        fields = ['action', 'item', 'kind', 'mime']
        if 'room' in cmd:
            fields += ['room', 'note']
        exact(cmd, fields)
        if cmd['kind'] not in ('before', 'after'):
            raise Denied('Expected a before or after photo')
        data = picture_bytes(request['data'], cmd['mime'])
    else:
        fields = {'issue': ('item','room','note'), 'edit': ('item','room','note','closed','completion'),
                  'submit': (), 'return': ('item','reason'), 'approve': (),
                  'assign-revisit': ('item','visit'), 'cancel-revisit': ('item','visit','reason'),
                  'complete-revisit': ('item','visit','completion','fieldRevision'),
                  'set-reviewer': ('username','active'), 'set-hold': ('item','reason','active'),
                  'release': ()}.get(action) if isinstance(action, str) else None
        if fields is None or request['data'] is not None:
            raise Denied('Unknown turnover command')
        exact(cmd, ('action', *fields))
    if 'item' in cmd:
        key(cmd['item'])
    if 'room' in cmd:
        label(cmd['room'], 80)
        label(cmd['note'], 2000, required=action == 'issue')
    if action == 'edit':
        if type(cmd['closed']) is not bool:
            raise Denied('Expected a completion status')
        label(cmd['completion'], 2000, required=cmd['closed'])
    if 'reason' in cmd:
        label(cmd['reason'], 1000)
    if 'visit' in cmd:
        key(cmd['visit'])
    if 'active' in cmd and type(cmd['active']) is not bool:
        raise Denied('Expected an appointment or hold status')
    if action == 'set-reviewer':
        label(cmd['username'], 120)
    if action == 'complete-revisit':
        label(cmd['completion'], 2000)
        revision = label(cmd['fieldRevision'], 56)
        edition(key(revision.partition('.')[0]), revision)
    return json.dumps(cmd, ensure_ascii=False), data


MOVE_IN_OPERATIONS = {
    'move-in-options': ('assignment',),
    'move-in-start': ('record', 'assignment', 'expected', 'propertyRevision', 'lease', 'resident'),
    'move-in-list': ('after',),
    'move-in-open': ('record',),
    'move-in-change': ('record', 'requestId', 'expected', 'command', 'data'),
    'move-in-photo': ('record', 'photo'),
    'move-in-original': ('record',),
    'move-in-offer': ('record',),
}

CLEANING_OPERATIONS = {
    'cleaning-options': ('assignment', 'project', 'revision'),
    'cleaning-bind': ('assignment', 'project', 'revision', 'contract', 'document', 'client', 'site'),
    'cleaning-accept': ('assignment', 'requestId', 'expected', 'note'),
    'cleaning-offer': ('assignment',),
}
RESTORATION_OPERATIONS = {
    'restoration-list': (),
    'restoration-options': ('project','revision'),
    'restoration-start': ('loss','business','project','revision','book','job','owner'),
    'restoration-open': ('loss',),
    'restoration-choices': ('loss',),
    'restoration-assign': ('loss','visit','scope'),
    'restoration-capture': ('loss','visit','photo','mime','caption','data'),
    'restoration-photo': ('loss','photo'),
    'restoration-submit': ('loss','visit','requestId','expected','fieldRevision','readings','actions','resolved','outstanding'),
    'restoration-close': ('loss','requestId','expected','note'),
    'restoration-offer': ('loss',),
}


def move_in_command(cmd, encoded):
    action = cmd.get('action') if isinstance(cmd, dict) else None
    operations = {'flag': ('room', 'note', 'mime'), 'submit': (), 'decide': ('exception', 'accepted', 'reason'),
                  'manager-sign': (), 'resident-sign': ('sha256',)}
    if not isinstance(action, str) or action not in operations:
        raise Denied('Unknown move-in action')
    exact(cmd, ('action', *operations[action]))
    photo = None
    if action == 'flag':
        label(cmd['room'], 80)
        label(cmd['note'], 2000)
        if cmd['mime'] is not None or encoded is not None:
            photo = picture_bytes(encoded, cmd['mime'])
    elif encoded is not None:
        raise Denied('Choose photos when adding an exception')
    if action == 'decide':
        key(cmd['exception'])
        label(cmd['reason'], 1000)
        if type(cmd['accepted']) is not bool:
            raise Denied('Choose a decision for this exception')
    if action == 'resident-sign' and (not isinstance(cmd['sha256'], str) or not re.fullmatch('[a-f0-9]{64}', cmd['sha256'])):
        raise Denied('Review the exact condition record before signing')
    return json.dumps(cmd, ensure_ascii=False), photo


def move_in_request(store, principal, operation, request):
    exact(request, ('resource', 'operation', *MOVE_IN_OPERATIONS[operation]))
    record = key(request['record']) if 'record' in request else None
    if operation == 'move-in-change':
        cmd, photo = move_in_command(request['command'], request['data'])
        fields = (record, key(request['requestId']), integer(request['expected'], 1, 2**31-1), cmd, photo)
        with store.mutation(principal) as db:
            revision, = db.execute('SELECT webos_turnover.move_in_change(%s,%s,%s,%s::jsonb,%s)', fields).fetchone()
        return {'revision':revision}
    if operation == 'move-in-start':
        revision = label(request['propertyRevision'],56)
        edition(key(revision.partition('.')[0]),revision)
        resident = label(request['resident'],41)
        if not resident.startswith('user:'):
            raise Denied('Choose a resident account')
        key(resident[5:])
        lease = label(request['lease'],64)
        expected = integer(request['expected'],1,2**31-1)
        with store.mutation(principal) as db:
            chosen, = db.execute('SELECT webos_turnover.move_in_start(%s,%s,%s,%s,%s,%s)',
                                 (record,key(request['assignment']),expected,revision,lease,resident)).fetchone()
        return {'id':str(chosen)}
    if operation == 'move-in-offer':
        with store.mutation(principal) as db:
            return db.execute('SELECT webos_turnover.move_in_offer(%s)',(record,)).fetchone()[0]
    with store.tree(principal) as db:
        if operation == 'move-in-options':
            return db.execute('SELECT webos_turnover.move_in_options(%s)',(key(request['assignment']),)).fetchone()[0]
        if operation == 'move-in-list':
            after = request['after']
            rows = [r[0] for r in db.execute('SELECT * FROM webos_turnover.move_in_list(%s)',
                                           (None if after is None else key(after),)).fetchall()]
            return {'entries':rows[:50],'next':rows[49]['id'] if len(rows)>50 else None}
        if operation == 'move-in-open':
            return db.execute('SELECT webos_turnover.move_in_open(%s)',(record,)).fetchone()[0]
        if operation == 'move-in-photo':
            mime, photo = db.execute('SELECT * FROM webos_turnover.move_in_photo(%s,%s)',(record,key(request['photo']))).fetchone()
            return {'mime':mime,'data':base64.b64encode(photo).decode('ascii')}
        filename, checksum, data = db.execute('SELECT * FROM webos_turnover.move_in_original(%s)',(record,)).fetchone()
        return {'name':filename,'sha256':checksum,'data':base64.b64encode(data).decode('ascii')}


def cleaning_request(store, principal, operation, request):
    exact(request, ('resource', 'operation', *CLEANING_OPERATIONS[operation]))
    target = key(request['assignment'])
    if operation == 'cleaning-options' or operation == 'cleaning-bind':
        project = key(request['project'])
        expected = edition(project, request['revision'])
        if operation == 'cleaning-options':
            with store.tree(principal) as db:
                return db.execute('SELECT webos_turnover.cleaning_options(%s,%s,%s)',(target,project,expected)).fetchone()[0]
        contract = label(request['contract'],64)
        document = label(request['document'],64)
        if any(not re.fullmatch(r'[A-Za-z0-9_-]+', value) for value in (contract, document)):
            raise Denied('Choose a saved service contract and document')
        client = label(request['client'],41)
        if not client.startswith('user:'):
            raise Denied('Choose a client account')
        key(client[5:])
        site = label(request['site'],100).strip()
        with store.mutation(principal) as db:
            bound, = db.execute('SELECT webos_turnover.cleaning_bind(%s,%s,%s,%s,%s,%s,%s)',
                               (target,project,expected,contract,document,client,site)).fetchone()
        return {'id':str(bound)}
    with store.mutation(principal) as db:
        if operation == 'cleaning-offer':
            return db.execute('SELECT webos_turnover.cleaning_offer(%s)',(target,)).fetchone()[0]
        accepted, = db.execute('SELECT webos_turnover.cleaning_accept(%s,%s,%s,%s)',
            (target,key(request['requestId']),integer(request['expected'],1,2**31-1),label(request['note'],2000).strip())).fetchone()
        return {'revision':accepted}


def restoration_readings(items):
    if not isinstance(items, list) or not 1 <= len(items) <= 50:
        raise Denied('Record at least one moisture reading')
    result = []
    for item in items:
        if not isinstance(item, dict):
            raise Denied('Expected an area, material and moisture percentage')
        exact(item, ('area','material','percent'))
        percent = item['percent']
        if type(percent) not in (int, float) or not 0 <= percent <= 100:
            raise Denied('Moisture readings must be between zero and 100 percent')
        result.append({'area':label(item['area'],100).strip(), 'material':label(item['material'],100).strip(),
                       'percent':percent})
    return json.dumps(result, ensure_ascii=False)


def restoration_request(store, principal, op, request):
    exact(request, ('resource','operation',*RESTORATION_OPERATIONS[op]))
    args = (key(request['loss']),) if 'loss' in request else ()
    if op in ('restoration-options','restoration-start'):
        project = key(request['project'])
        revision = edition(project, request['revision'])
        if op == 'restoration-options':
            args = (project,revision)
        else:
            owner = label(request['owner'],41)
            if not owner.startswith('user:'):
                raise Denied('Choose the property owner’s WebOS account')
            key(owner[5:])
            args += (key(request['business']),project,revision,label(request['book'],128),label(request['job'],128),owner)
    if 'visit' in request:
        args += (key(request['visit']),)
    if op == 'restoration-assign':
        args += (label(request['scope'],200).strip(),)
    elif op == 'restoration-capture':
        args += (key(request['photo']),request['mime'],label(request['caption'],200).strip(),
                 picture_bytes(request['data'],request['mime']))
    elif op == 'restoration-photo':
        with store.tree(principal) as db:
            mime, data = db.execute('SELECT * FROM webos_turnover.restoration_photo_bytes(%s,%s)',
                                    (*args,key(request['photo']))).fetchone()
            return {'mime':mime,'data':base64.b64encode(data).decode('ascii')}
    elif op in ('restoration-submit','restoration-close'):
        args += (key(request['requestId']),integer(request['expected'],1,2**31-1))
        if op == 'restoration-submit':
            resolved, outstanding = request['resolved'], request['outstanding']
            if not isinstance(resolved,list) or len(resolved)>50 or not isinstance(outstanding,list) or len(outstanding)>20:
                raise Denied('Expected the work completed and still outstanding')
            field_revision = request['fieldRevision']
            if not isinstance(field_revision,str) or '.' not in field_revision:
                raise Denied('Expected a signed Field Service revision')
            edition(key(field_revision.split('.',1)[0]),field_revision)
            args += (field_revision,restoration_readings(request['readings']),label(request['actions'],4000).strip(),
                     [UUID(key(k)) for k in resolved],[label(t,200).strip() for t in outstanding])
        else:
            args += (label(request['note'],4000).strip(),)
    function = op.replace('-', '_')
    parameters = ','.join(['%s']*len(args))
    access = store.tree if op in ('restoration-list','restoration-options','restoration-open','restoration-choices') else store.mutation
    with access(principal) as db:
        return db.execute(f'SELECT webos_turnover.{function}({parameters})',args).fetchone()[0]


def dispatch(store, principal, request):
    if principal.kind != 'registered' or request.get('resource') != 'turnover':
        raise Denied('Sign in for assigned turnovers')
    operation = request.get('operation')
    if isinstance(operation, str) and operation in MOVE_IN_OPERATIONS:
        return move_in_request(store, principal, operation, request)
    if isinstance(operation, str) and operation in CLEANING_OPERATIONS:
        return cleaning_request(store, principal, operation, request)
    if isinstance(operation, str) and operation in RESTORATION_OPERATIONS:
        return restoration_request(store, principal, operation, request)
    if operation == 'register-approved-pdf':
        exact(request, ('resource', 'operation', 'assignment', 'revision', 'path', 'sha256'))
        checksum = request['sha256']
        if not isinstance(checksum, str) or not re.fullmatch(r'[a-f0-9]{64}', checksum):
            raise Denied('Expected the saved PDF checksum')
        path = list(parts(request['path']))
        if not path or not path[-1].lower().endswith('.pdf'):
            raise Denied('Choose the approved PDF')
        with store.mutation(principal) as db:
            return db.execute('SELECT webos_turnover.register_approved_pdf(%s,%s,%s::text[],%s)',
                (key(request['assignment']), integer(request['revision'], 1, 2**31 - 1), path, checksum)).fetchone()[0]
    commands = {
        'list': (), 'assignments': (), 'units': ('portfolio','edition'), 'handoffs': (), 'revisit-options': ('assignment',),
        'bind': ('assignment','portfolio','edition','book','unit'), 'open': ('assignment',),
        'photo': ('assignment','photo'), 'change': ('assignment','requestId','expected','command','data'),
    }
    if not isinstance(operation, str) or operation not in commands:
        raise Denied('Unknown turnover operation')
    exact(request, ('resource','operation', *commands[operation]))
    target = key(request['assignment']) if 'assignment' in request else None
    if 'portfolio' in request:
        project = key(request['portfolio'])
        rev = edition(project, request['edition'])
    if operation == 'change':
        cmd, picture = mutation(request)
        request_id = key(request['requestId'])
        expected = integer(request['expected'], 1, 2**31 - 1)
        with store.mutation(principal) as db:
            accepted, = db.execute('SELECT webos_turnover.change(%s,%s,%s,%s::jsonb,%s)',
                                   (target, request_id, expected, cmd, picture)).fetchone()
        return {'revision': accepted}
    if operation == 'bind':
        with store.mutation(principal) as db:
            db.execute('SELECT webos_turnover.bind(%s,%s,%s,%s,%s)',
                       (target, project, rev, label(request['book'],128), label(request['unit'],128))).fetchone()
        return {'id': target}
    with store.tree(principal) as db:
        if operation == 'open':
            return db.execute('SELECT webos_turnover.open_report(%s)', (target,)).fetchone()[0]
        if operation == 'photo':
            mime, data = db.execute('SELECT * FROM webos_turnover.photo_bytes(%s,%s)', (target,key(request['photo']))).fetchone()
            return {'mime':mime, 'data':base64.b64encode(data).decode('ascii')}
        if operation == 'units':
            rows = db.execute('SELECT * FROM webos_turnover.units(%s,%s)', (project,rev))
        elif operation == 'assignments':
            rows = db.execute('SELECT * FROM webos_turnover.assignments()')
        elif operation == 'handoffs':
            rows = db.execute('SELECT * FROM webos_turnover.handoffs()')
        elif operation == 'revisit-options':
            rows = db.execute('SELECT * FROM webos_turnover.revisit_options(%s)', (target,))
        else:
            rows = db.execute('SELECT * FROM webos_turnover.list_reports()')
        return {'entries':[row[0] for row in rows]}
