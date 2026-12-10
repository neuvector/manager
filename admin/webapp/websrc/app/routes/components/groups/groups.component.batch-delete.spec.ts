import { EventEmitter } from '@angular/core';
import { fakeAsync, tick } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { Group } from '@common/types';
import { GroupsComponent } from './groups.component';

const makeGroup = (over: Record<string, unknown> = {}): Group =>
  ({
    name: 'nv.svc.ns',
    cfg_type: 'learned',
    kind: 'container',
    reserved: false,
    members: [],
    policy_rules: [],
    response_rules: [],
    ...over,
  }) as unknown as Group;

describe('GroupsComponent batch removal of unused groups', () => {
  let component: GroupsComponent;
  let confirm: EventEmitter<void>;
  let dialogRef: any;
  let dialog: any;
  let groupsService: any;
  let notificationService: any;
  const translate = { instant: (key: string) => key };

  // Constructor argument order: utils, groupsService, serviceModeService,
  // notificationService, authUtilsService, dialog, translate, utilsService,
  // route, ruleDetailModalService, domSanitizer, titleCasePipe,
  // federatedConfigurationService.
  beforeEach(() => {
    confirm = new EventEmitter<void>();
    dialogRef = {
      componentInstance: {
        confirm,
        onCancel: jasmine.createSpy('onCancel'),
        loading: true,
      },
    };
    dialog = { open: jasmine.createSpy('open').and.returnValue(dialogRef) };
    groupsService = {
      getGroupInfo: jasmine.createSpy('getGroupInfo'),
      removeGroupData: jasmine
        .createSpy('removeGroupData')
        .and.returnValue(of({})),
    };
    notificationService = {
      open: jasmine.createSpy('open'),
      openError: jasmine.createSpy('openError'),
    };
    component = new GroupsComponent(
      {} as any,
      groupsService,
      {} as any,
      notificationService,
      {} as any,
      dialog,
      translate as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any
    );
    component.getGroups = jasmine.createSpy('getGroups');
  });

  describe('isUnusedLearnedGroup', () => {
    it('accepts a learned container group with no members', () => {
      expect(component.isUnusedLearnedGroup(makeGroup())).toBeTrue();
    });

    it('rejects a learned group that still has members', () => {
      expect(
        component.isUnusedLearnedGroup(makeGroup({ members: [{ id: 'c1' }] }))
      ).toBeFalse();
    });

    ['user_created', 'federal', 'ground', 'crd'].forEach(cfgType => {
      it(`rejects a ${cfgType} group even when it has no members`, () => {
        expect(
          component.isUnusedLearnedGroup(makeGroup({ cfg_type: cfgType }))
        ).toBeFalse();
      });
    });

    it('rejects reserved groups', () => {
      expect(
        component.isUnusedLearnedGroup(makeGroup({ reserved: true }))
      ).toBeFalse();
    });

    it('rejects ip_service groups', () => {
      expect(
        component.isUnusedLearnedGroup(makeGroup({ kind: 'ip_service' }))
      ).toBeFalse();
    });

    it('fails safe when membership is unknown', () => {
      expect(
        component.isUnusedLearnedGroup(makeGroup({ members: undefined }))
      ).toBeFalse();
    });

    it('fails safe for a missing group', () => {
      expect(component.isUnusedLearnedGroup(null)).toBeFalse();
      expect(component.isUnusedLearnedGroup(undefined)).toBeFalse();
    });
  });

  describe('openBatchDeleteDialog', () => {
    const a = makeGroup({ name: 'nv.a.ns' });
    const b = makeGroup({ name: 'nv.b.ns' });
    const inUse = makeGroup({ name: 'nv.c.ns', members: [{ id: 'c1' }] });

    const select = (selected: Group[]) => {
      component.selectedGroups = selected;
      component.removableGroups = selected.filter(g =>
        component.isUnusedLearnedGroup(g)
      );
    };

    it('does nothing when no selected group is removable', () => {
      select([inUse]);
      component.openBatchDeleteDialog();
      expect(dialog.open).not.toHaveBeenCalled();
    });

    it('lists the groups and the skipped count in the dialog', () => {
      select([a, b, inUse]);
      component.openBatchDeleteDialog();
      const data = dialog.open.calls.mostRecent().args[1].data;
      expect(data.message).toContain('(2)');
      expect(data.message).toContain('nv.a.ns');
      expect(data.message).toContain('nv.b.ns');
      expect(data.message).not.toContain('nv.c.ns');
      expect(data.supplemental).toContain('group.BATCH_REMOVE_SKIPPED: 1');
    });

    it('warns when removable groups have rules', () => {
      select([makeGroup({ name: 'nv.r.ns', policy_rules: [{ id: 1 }] })]);
      component.openBatchDeleteDialog();
      const data = dialog.open.calls.mostRecent().args[1].data;
      expect(data.supplemental).toContain('group.HAS_RULES_WARNING');
    });

    it('does not delete anything before the user confirms', () => {
      select([a, b]);
      component.openBatchDeleteDialog();
      expect(groupsService.getGroupInfo).not.toHaveBeenCalled();
      expect(groupsService.removeGroupData).not.toHaveBeenCalled();
    });

    it('removes confirmed groups and refreshes the list', fakeAsync(() => {
      groupsService.getGroupInfo.and.callFake((n: string) =>
        of(makeGroup({ name: n }))
      );
      select([a, b]);
      component.openBatchDeleteDialog();
      confirm.emit();
      expect(groupsService.removeGroupData.calls.allArgs()).toEqual(
        jasmine.arrayContaining([['nv.a.ns'], ['nv.b.ns']])
      );
      expect(groupsService.removeGroupData).toHaveBeenCalledTimes(2);
      expect(notificationService.open).toHaveBeenCalledWith(
        'group.BATCH_REMOVE_RESULT: 2'
      );
      expect(dialogRef.componentInstance.onCancel).toHaveBeenCalled();
      expect(component.getGroups).not.toHaveBeenCalled();
      tick(2000);
      expect(component.getGroups).toHaveBeenCalledTimes(1);
    }));

    it('skips a group that gained members since the list loaded', fakeAsync(() => {
      groupsService.getGroupInfo.and.callFake((n: string) =>
        of(
          n === 'nv.b.ns'
            ? makeGroup({ name: n, members: [{ id: 'c9' }] })
            : makeGroup({ name: n })
        )
      );
      select([a, b]);
      component.openBatchDeleteDialog();
      confirm.emit();
      expect(groupsService.removeGroupData).toHaveBeenCalledTimes(1);
      expect(groupsService.removeGroupData).toHaveBeenCalledWith('nv.a.ns');
      expect(groupsService.removeGroupData).not.toHaveBeenCalledWith('nv.b.ns');
      const summary = notificationService.open.calls.mostRecent().args[0];
      expect(summary).toContain('group.BATCH_REMOVE_RESULT: 1');
      expect(summary).toContain('nv.b.ns');
      tick(2000);
    }));

    it('does not delete when the fresh state has no membership data', fakeAsync(() => {
      groupsService.getGroupInfo.and.callFake((n: string) =>
        of(makeGroup({ name: n, members: undefined }))
      );
      select([a]);
      component.openBatchDeleteDialog();
      confirm.emit();
      expect(groupsService.removeGroupData).not.toHaveBeenCalled();
      tick(2000);
    }));

    it('does not delete when the fresh lookup fails, and reports it', fakeAsync(() => {
      groupsService.getGroupInfo.and.returnValue(
        throwError(() => ({ error: 'lookup failed' }))
      );
      select([a]);
      component.openBatchDeleteDialog();
      confirm.emit();
      expect(groupsService.removeGroupData).not.toHaveBeenCalled();
      expect(notificationService.openError).toHaveBeenCalled();
      expect(notificationService.openError.calls.mostRecent().args[0]).toBe(
        'lookup failed'
      );
      tick(2000);
    }));

    it('reports a failed delete and still processes the others', fakeAsync(() => {
      groupsService.getGroupInfo.and.callFake((n: string) =>
        of(makeGroup({ name: n }))
      );
      groupsService.removeGroupData.and.callFake((n: string) =>
        n === 'nv.a.ns' ? throwError(() => ({ error: 'boom' })) : of({})
      );
      select([a, b]);
      component.openBatchDeleteDialog();
      confirm.emit();
      expect(groupsService.removeGroupData).toHaveBeenCalledTimes(2);
      expect(notificationService.open).not.toHaveBeenCalled();
      const [err, msg] = notificationService.openError.calls.mostRecent().args;
      expect(err).toBe('boom');
      expect(msg).toContain('group.BATCH_REMOVE_RESULT: 1');
      expect(msg).toContain('group.BATCH_REMOVE_FAILED: nv.a.ns');
      tick(2000);
    }));

    it('clears the selection after finishing', fakeAsync(() => {
      groupsService.getGroupInfo.and.callFake((n: string) =>
        of(makeGroup({ name: n }))
      );
      select([a]);
      component.openBatchDeleteDialog();
      confirm.emit();
      expect(component.selectedGroups).toEqual([]);
      expect(component.removableGroups).toEqual([]);
      tick(2000);
    }));
  });
});
