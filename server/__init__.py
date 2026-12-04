"""Signed operations for a turnover bound to an existing Field Service assignment."""

import base64
import json
from uuid import UUID

from webos_storage.policy import Denied, exact, integer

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
        encoded = request['data']
        if not isinstance(encoded, str) or len(encoded) > 4 * ((MAX_PHOTO + 2) // 3):
            raise Denied('Choose a photo of at most 16 MiB')
        try:
            data = base64.b64decode(encoded, validate=True)
        except ValueError:
            raise Denied('Invalid photo encoding') from None
        is_image = ((cmd['mime'] == 'image/jpeg' and data[:3] == b'\xff\xd8\xff')
                    or (cmd['mime'] == 'image/png' and data.startswith(b'\x89PNG\r\n\x1a\n'))
                    or (cmd['mime'] == 'image/webp' and data[:4] == b'RIFF' and data[8:12] == b'WEBP'))
        if not is_image or len(data) > MAX_PHOTO:
            raise Denied('Choose a JPEG, PNG or WebP photo of at most 16 MiB')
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


def dispatch(store, principal, request):
    if principal.kind != 'registered' or request.get('resource') != 'turnover':
        raise Denied('Sign in for assigned turnovers')
    operation = request.get('operation')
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
