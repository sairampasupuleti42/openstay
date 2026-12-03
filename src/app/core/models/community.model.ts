export type CommunityPostStatus = 'draft' | 'published' | 'deleted';
export type CommunityPostAudience = 'private' | 'community';

export interface CommunityPostOwnerView {
  postId: string;
  body: string;
  status: CommunityPostStatus;
  audience: CommunityPostAudience;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface CommunityPostAuthorView {
  displayName: string;
  username: string;
}

export interface CommunityPostView extends CommunityPostOwnerView {
  status: 'published';
  author: CommunityPostAuthorView;
}

export interface CommunityPostPage {
  items: CommunityPostOwnerView[];
  hasMore: boolean;
  nextCursor: string | null;
}
