import { describe, expect, it } from 'vitest';
import { addToGroup, type GroupedSettings, leaveGroup, removeFromGroup, renameGroup, ungroup } from '../src/core/groups';

const settings = (over: Partial<GroupedSettings> = {}): GroupedSettings => ({
	folderGroups: [{ name: 'Filed', tags: ['source', 'type'] }],
	folderOrder: ['inbox', 'filed'],
	folderOrderEnd: [],
	flatFolders: ['filed'],
	exclusiveFolders: [],
	hiddenFolders: [],
	folderIcons: { filed: 'lucide-folder', source: 'lucide-hash' },
	...over,
});

describe('addToGroup', () => {
	it('adds a folder to a group, matching its name whatever the case', () => {
		expect(addToGroup([{ name: 'Filed', tags: ['source'] }], 'filed', 'Type')).toEqual([{ name: 'Filed', tags: ['source', 'type'] }]);
	});

	it('starts a new group under the name as typed', () => {
		expect(addToGroup([], 'About', 'domain')).toEqual([{ name: 'About', tags: ['domain'] }]);
	});

	// A folder can be in one group only.
	it('takes the folder out of the group it was in', () => {
		const groups = [
			{ name: 'A', tags: ['source', 'type'] },
			{ name: 'B', tags: ['domain'] },
		];
		expect(addToGroup(groups, 'B', 'source')).toEqual([
			{ name: 'A', tags: ['type'] },
			{ name: 'B', tags: ['domain', 'source'] },
		]);
	});
});

describe('removeFromGroup', () => {
	it('takes a folder out, and a group left empty goes', () => {
		expect(removeFromGroup([{ name: 'Filed', tags: ['source', 'type'] }], 'source')).toEqual([{ name: 'Filed', tags: ['type'] }]);
		expect(removeFromGroup([{ name: 'Filed', tags: ['source'] }], 'source')).toEqual([]);
	});
});

describe('renameGroup', () => {
	// A group works as a folder in the other settings, so those follow it.
	it('renames the group and every folder setting stored under its name', () => {
		const patch = renameGroup(settings(), 'Filed', 'Kind');
		expect(patch.folderGroups).toEqual([{ name: 'Kind', tags: ['source', 'type'] }]);
		expect(patch.folderOrder).toEqual(['inbox', 'kind']);
		expect(patch.flatFolders).toEqual(['kind']);
		expect(patch.folderIcons).toEqual({ kind: 'lucide-folder', source: 'lucide-hash' });
	});

	it('changes nothing when another group has the new name already', () => {
		const s = settings({ folderGroups: [{ name: 'Filed', tags: ['source'] }, { name: 'Kind', tags: ['type'] }] });
		expect(renameGroup(s, 'Filed', 'kind')).toEqual({});
	});

	it('lets a group change only the case of its name', () => {
		expect(renameGroup(settings(), 'Filed', 'filed').folderGroups).toEqual([{ name: 'filed', tags: ['source', 'type'] }]);
	});
});

describe('ungroup', () => {
	it('takes the group apart and drops the folder settings stored under its name', () => {
		const patch = ungroup(settings(), 'filed');
		expect(patch.folderGroups).toEqual([]);
		expect(patch.folderOrder).toEqual(['inbox']);
		expect(patch.flatFolders).toEqual([]);
		expect(patch.folderIcons).toEqual({ source: 'lucide-hash' });
	});
});

describe('leaveGroup', () => {
	it('takes a folder out of its group', () => {
		expect(leaveGroup(settings(), 'source')).toEqual({ folderGroups: [{ name: 'Filed', tags: ['type'] }] });
	});

	// The last folder leaving ends the group, so its settings go too, as with Ungroup.
	it('drops the settings stored under a group that the last folder leaves', () => {
		const patch = leaveGroup(settings({ folderGroups: [{ name: 'Filed', tags: ['source'] }] }), 'source');
		expect(patch.folderGroups).toEqual([]);
		expect(patch.folderOrder).toEqual(['inbox']);
		expect(patch.folderIcons).toEqual({ source: 'lucide-hash' });
	});
});

describe('settings under a folder in a group', () => {
	// Hiding a merged folder in a group stores its path in the group.
	it('follow a rename, and go with the group', () => {
		const s = settings({ hiddenFolders: ['filed/bar', 'other'] });
		expect(renameGroup(s, 'Filed', 'Kind').hiddenFolders).toEqual(['kind/bar', 'other']);
		expect(ungroup(s, 'Filed').hiddenFolders).toEqual(['other']);
	});
});

describe('ungroup a group left out', () => {
	// A folder took the group's name, so what is stored under it is that folder's now.
	it('keeps the settings stored under its name', () => {
		const patch = ungroup(settings(), 'Filed', true);
		expect(patch).toEqual({ folderGroups: [] });
	});
});
