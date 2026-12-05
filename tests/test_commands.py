import json
import unittest
from uuid import uuid4

from server import move_in_command, mutation


class TurnoverHandoffCommands(unittest.TestCase):
    def parse(self, **command):
        encoded, data = mutation({'command': command, 'data': None})
        self.assertIsNone(data)
        return json.loads(encoded)

    def test_revisit_requires_a_canonical_field_service_revision(self):
        change = dict(action='complete-revisit', item=str(uuid4()), visit=str(uuid4()),
                      completion='Replaced the trap and checked for leaks.')
        project = str(uuid4())
        self.assertEqual(self.parse(**change, fieldRevision=project + '.3')['visit'], change['visit'])
        for revision in (project, project + '.', 'unknown.3', project + '.A', project + '.3.1'):
            with self.subTest(revision=revision), self.assertRaises(ValueError):
                self.parse(**change, fieldRevision=revision)

    def test_closing_an_item_does_not_remove_its_leasing_hold(self):
        item = str(uuid4())
        change = dict(action='edit', item=item, room='Hall', note='Exit lamp',
                      closed=True, completion='Bulb replaced')
        self.assertEqual(self.parse(**change), change)
        with self.assertRaises(ValueError):
            self.parse(**change, active=False)
        clear = dict(action='set-hold', item=item, active=False, reason='Backup power tested')
        self.assertEqual(self.parse(**clear), clear)
        for replacement in (dict(reason='  '), dict(active='false')):
            with self.subTest(replacement=replacement), self.assertRaises(ValueError):
                self.parse(**(clear | replacement))

    def test_actor_and_release_time_come_from_the_signed_session(self):
        self.assertEqual(self.parse(action='release'), {'action': 'release'})
        for supplied in (dict(actor='manager'), dict(at='2026-12-04'), dict(assignment=str(uuid4()))):
            with self.subTest(supplied=supplied), self.assertRaises(ValueError):
                self.parse(action='release', **supplied)

    def test_resident_signs_the_exact_condition_digest(self):
        command = {'action':'resident-sign', 'sha256':'a' * 64}
        encoded, photo = move_in_command(command, None)
        self.assertEqual(json.loads(encoded), command)
        self.assertIsNone(photo)
        for invalid in ({'action':'resident-sign'}, dict(command,sha256='invalid'), dict(command,actor='resident')):
            with self.subTest(command=invalid), self.assertRaises(ValueError):
                move_in_command(invalid, None)

    def test_repair_exception_accepts_only_a_real_image_or_no_photo(self):
        command = {'action':'flag','room':'Hallway','note':'Scraped floorboard','mime':None}
        self.assertIsNone(move_in_command(command, None)[1])
        with self.assertRaises(ValueError):
            move_in_command(dict(command,mime='image/png'), 'bm90IGFuIGltYWdl')


if __name__ == '__main__':
    unittest.main()
