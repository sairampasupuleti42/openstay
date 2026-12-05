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

export interface CommunityFeedCommentPreview {
  commentId: string;
  body: string;
  authorDisplayName: string;
  createdAt: string;
}

export interface CommunityFeedPost {
  postId: string;
  body: string;
  author: CommunityPostAuthorView;
  createdAt: string;
  publishedAt: string;
  reactionCount: number;
  commentCount: number;
  likedByMe: boolean;
  isFollowed: boolean;
  own: boolean;
  comments: CommunityFeedCommentPreview[];
}

export interface CommunityFeedPage {
  items: CommunityFeedPost[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface CommunityPostEngagement {
  reactionCount: number;
  commentCount: number;
  likedByMe: boolean;
  commentPreview: Array<{
    commentId: string;
    body: string;
    createdAt: string;
  }>;
}

export interface CommunityComment {
  commentId: string;
  postId: string;
  body: string;
  author: CommunityPostAuthorView;
  createdAt: string;
  updatedAt: string;
  own: boolean;
}

export interface CommunityCommentPage {
  items: CommunityComment[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface CommunityNotificationPreferences {
  followers: boolean;
  likes: boolean;
  comments: boolean;
}
