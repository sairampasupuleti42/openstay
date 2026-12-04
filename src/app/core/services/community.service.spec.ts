import { TestBed } from '@angular/core/testing';
import { FirebaseApp } from '@angular/fire/app';
import { vi } from 'vitest';
import { CommunityService } from './community.service';

const mocks = vi.hoisted(() => ({
  getFunctions: vi.fn(),
  httpsCallable: vi.fn(),
  connectFunctionsEmulator: vi.fn(),
}));
vi.mock('firebase/functions', async (original) => ({
  ...await original<typeof import('firebase/functions')>(),
  ...mocks,
}));

describe('CommunityService', () => {
  it('uses the community publishing, pagination, and audience read callables', async () => {
    const call = vi.fn().mockResolvedValue({ data: { postId: 'post-id' } });
    mocks.getFunctions.mockReturnValue({});
    mocks.httpsCallable.mockReturnValue(call);
    TestBed.configureTestingModule({
      providers: [CommunityService, { provide: FirebaseApp, useValue: {} }],
    });
    const service = TestBed.inject(CommunityService);

    await service.createDraft('A post', 'create-idempotency-key');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'createCommunityPostDraft');
    expect(call).toHaveBeenLastCalledWith({ body: 'A post', idempotencyKey: 'create-idempotency-key' });
    await service.publish('post-id', 'publish-idempotency-key');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'publishCommunityPost');
    expect(call).toHaveBeenLastCalledWith({
      postId: 'post-id',
      confirmed: true,
      idempotencyKey: 'publish-idempotency-key',
    });
    await service.listMine(null);
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'listMyCommunityPosts');
    await service.get('post-id');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'getCommunityPost');
  });

  it('uses server callables for feeds, engagement, comments, and notification preferences', async () => {
    const call = vi.fn().mockResolvedValue({ data: {} });
    mocks.getFunctions.mockReturnValue({});
    mocks.httpsCallable.mockReturnValue(call);
    TestBed.configureTestingModule({
      providers: [CommunityService, { provide: FirebaseApp, useValue: {} }],
    });
    const service = TestBed.inject(CommunityService);

    await service.feed('following', 'cursor-token');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'getCommunityFeed');
    expect(call).toHaveBeenLastCalledWith({ feed: 'following', cursor: 'cursor-token' });
    await service.follow('member_name', true, 'follow-operation-key');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'setCommunityFollow');
    await service.react('post-id', true, 'reaction-operation-key');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'setCommunityReaction');
    await service.comments('post-id', null);
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'listCommunityComments');
    await service.createComment('post-id', 'A comment', 'comment-operation-key');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'createCommunityComment');
    await service.updateNotificationPreferences({ followers: true, likes: false, comments: true });
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(
      expect.anything(), 'setCommunityNotificationPreferences',
    );
  });
});
