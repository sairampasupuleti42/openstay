"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.setCommunityNotificationPreferences = exports.getCommunityNotificationPreferences = exports.deleteCommunityComment = exports.updateCommunityComment = exports.createCommunityComment = exports.listCommunityComments = exports.setCommunityReaction = exports.setCommunityFollow = exports.getCommunityPostEngagement = exports.getCommunityFeed = void 0;
exports.readEligibleMember = readEligibleMember;
exports.listFeed = listFeed;
exports.validatePublishedParent = validatePublishedParent;
exports.readPostEngagement = readPostEngagement;
exports.updateFollow = updateFollow;
exports.updateReaction = updateReaction;
exports.readComments = readComments;
exports.createComment = createComment;
exports.editComment = editComment;
exports.removeComment = removeComment;
exports.readNotificationPreferences = readNotificationPreferences;
exports.updateNotificationPreferences = updateNotificationPreferences;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const app_check_js_1 = require("../app-check.js");
const firestore_db_js_1 = require("../firestore-db.js");
const blocking_js_1 = require("../trust/blocking.js");
const policy_js_1 = require("../trust-safety/policy.js");
const public_listings_js_1 = require("../hosting/public-listings.js");
const eligibility_js_1 = require("./eligibility.js");
const callableOptions = { region: 'us-central1', enforceAppCheck: app_check_js_1.enforceAppCheck };
const uidPattern = /^[^/]{1,128}$/;
const postIdPattern = /^[a-f0-9]{64}$/;
const commentIdPattern = /^[a-f0-9]{64}$/;
const idempotencyPattern = /^[A-Za-z0-9_-]{16,128}$/;
const maxFollowedMembers = 50;
const feedPageSize = 10;
const feedScanLimit = 50;
const commentPageSize = 20;
const commentPreviewSize = 2;
const maxCommentBytes = 2048;
const followQueryChunkSize = 30;
const notificationPreferences = ['followers', 'likes', 'comments'];
exports.getCommunityFeed = (0, https_1.onCall)(callableOptions, (request) => listFeed(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getCommunityPostEngagement = (0, https_1.onCall)(callableOptions, (request) => readPostEngagement(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.setCommunityFollow = (0, https_1.onCall)(callableOptions, (request) => updateFollow(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.setCommunityReaction = (0, https_1.onCall)(callableOptions, (request) => updateReaction(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.listCommunityComments = (0, https_1.onCall)(callableOptions, (request) => readComments(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.createCommunityComment = (0, https_1.onCall)(callableOptions, (request) => createComment(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.updateCommunityComment = (0, https_1.onCall)(callableOptions, (request) => editComment(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.deleteCommunityComment = (0, https_1.onCall)(callableOptions, (request) => removeComment(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.getCommunityNotificationPreferences = (0, https_1.onCall)(callableOptions, (request) => readNotificationPreferences(request, (0, firestore_db_js_1.getTargetFirestore)()));
exports.setCommunityNotificationPreferences = (0, https_1.onCall)(callableOptions, (request) => updateNotificationPreferences(request, (0, firestore_db_js_1.getTargetFirestore)()));
function caller(request) {
    const uid = request.auth?.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to continue.');
    if (request.auth?.token.email_verified !== true) {
        throw new https_1.HttpsError('failed-precondition', 'Verify your email before continuing.');
    }
    return uid;
}
function inputObject(data, fields) {
    if (!data || typeof data !== 'object' || Array.isArray(data)
        || Object.keys(data).some((key) => !fields.includes(key))) {
        throw new https_1.HttpsError('invalid-argument', 'The community request is invalid.');
    }
    return data;
}
function digest(value) {
    return (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
}
function validIdempotencyKey(value) {
    return typeof value === 'string' && idempotencyPattern.test(value);
}
function text(value) {
    return typeof value === 'string'
        && value.trim().length > 0
        && Buffer.byteLength(value.trim(), 'utf8') <= maxCommentBytes;
}
function cursorToken(cursor) {
    return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}
function parseCursor(value, kind) {
    if (value === undefined || value === null)
        return null;
    if (typeof value !== 'string' || value.length > 256) {
        throw new https_1.HttpsError('invalid-argument', 'The community page cursor is invalid.');
    }
    try {
        const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
            throw new Error();
        const data = parsed;
        const timeKey = kind === 'feed' ? 'publishedAt' : 'createdAt';
        const idPattern = kind === 'feed' ? postIdPattern : commentIdPattern;
        if (typeof data['id'] !== 'string' || !idPattern.test(data['id'])
            || !Number.isSafeInteger(data[timeKey]) || data[timeKey] < 0
            || Object.keys(data).length !== 2)
            throw new Error();
        return parsed;
    }
    catch {
        throw new https_1.HttpsError('invalid-argument', 'The community page cursor is invalid.');
    }
}
function notificationPreferenceFor(type) {
    if (type === 'community_new_follower')
        return 'followers';
    if (type === 'community_post_liked')
        return 'likes';
    return 'comments';
}
function notificationText(type) {
    if (type === 'community_new_follower') {
        return { title: 'New follower', message: 'A member started following you.' };
    }
    if (type === 'community_post_liked') {
        return { title: 'New like', message: 'A member liked one of your posts.' };
    }
    return { title: 'New comment', message: 'A member commented on one of your posts.' };
}
async function queueNotification(transaction, db, eventKey, recipientUid, postId, type, now) {
    const id = digest(`community-notification\0${eventKey}`);
    const notificationRef = db.doc(`notifications/${id}`);
    const markerRef = db.doc(`notificationEvents/${id}`);
    const countRef = db.doc(`notificationCounts/${recipientUid}`);
    const preferencesRef = db.doc(`communityNotificationPreferences/${recipientUid}`);
    const [notification, marker, count, preferences] = await Promise.all([
        transaction.get(notificationRef),
        transaction.get(markerRef),
        transaction.get(countRef),
        transaction.get(preferencesRef),
    ]);
    if (marker.exists)
        return;
    if (notification.exists) {
        if (notification.data()?.['recipientUid'] !== recipientUid) {
            throw new https_1.HttpsError('failed-precondition', 'The notification record requires attention.');
        }
        transaction.create(markerRef, { recipientUid });
        return;
    }
    const settings = preferences.data();
    if (settings && (settings['uid'] !== recipientUid
        || Object.keys(settings).some((key) => !['uid', 'followers', 'likes', 'comments', 'updatedAt'].includes(key))
        || notificationPreferences.some((key) => settings[key] !== undefined && typeof settings[key] !== 'boolean'))) {
        throw new https_1.HttpsError('failed-precondition', 'The notification preference record requires attention.');
    }
    if (settings?.[notificationPreferenceFor(type)] !== true)
        return;
    const unreadCount = count.data()?.['unreadCount'] ?? 0;
    if (!Number.isInteger(unreadCount) || unreadCount < 0) {
        throw new https_1.HttpsError('failed-precondition', 'The notification count requires attention.');
    }
    const copy = notificationText(type);
    transaction.create(notificationRef, {
        notificationId: id,
        recipientUid,
        type,
        ...(postId ? { communityPostId: postId } : {}),
        title: copy.title,
        message: copy.message,
        createdAt: now,
        read: false,
    });
    transaction.create(markerRef, { recipientUid });
    transaction.set(countRef, {
        recipientUid,
        unreadCount: unreadCount + 1,
        updatedAt: now,
    });
}
async function readEligibleMember(transaction, db, uid, requireDiscoverable) {
    const [user, restrictions, settings] = await Promise.all([
        transaction.get(db.doc(`users/${uid}`)),
        transaction.get(db.doc(`userRestrictions/${uid}`)),
        requireDiscoverable
            ? transaction.get(db.doc(`memberDiscoverySettings/${uid}`))
            : Promise.resolve(null),
    ]);
    const userData = user.data();
    const restrictionData = restrictions.data();
    if (!user.exists || userData?.['accountStatus'] !== 'active'
        || (0, policy_js_1.summaryHasActiveRestriction)(restrictionData, uid, 'FULL_ACCOUNT')
        || (requireDiscoverable
            && (settings?.data()?.['enabled'] !== true
                || (0, policy_js_1.summaryHasActiveRestriction)(restrictionData, uid, 'DISCOVERY')))
        || !(await (0, eligibility_js_1.hasVerifiedEmail)(uid))) {
        return null;
    }
    const displayName = userData?.['displayName'];
    const username = userData?.['username'];
    if (typeof displayName !== 'string' || !displayName.trim()
        || displayName.length > 100 || !(0, public_listings_js_1.isSafePublicText)(displayName.trim())
        || typeof username !== 'string' || !/^[a-z0-9_]{3,20}$/.test(username)) {
        return null;
    }
    return { displayName: displayName.trim(), username };
}
function publishedPost(id, data) {
    if (!data || data['status'] !== 'published' || data['audience'] !== 'community'
        || typeof data['authorUid'] !== 'string'
        || typeof data['body'] !== 'string' || !(0, public_listings_js_1.isSafePublicText)(data['body'])
        || !(data['publishedAt'] instanceof firestore_1.Timestamp)
        || !(data['createdAt'] instanceof firestore_1.Timestamp)
        || (data['reactionCount'] !== undefined
            && (!Number.isInteger(data['reactionCount']) || data['reactionCount'] < 0))
        || (data['commentCount'] !== undefined
            && (!Number.isInteger(data['commentCount']) || data['commentCount'] < 0))) {
        return null;
    }
    return {
        postId: id,
        authorUid: data['authorUid'],
        body: data['body'],
        createdAt: data['createdAt'],
        publishedAt: data['publishedAt'],
        reactionCount: data['reactionCount'] ?? 0,
        commentCount: data['commentCount'] ?? 0,
    };
}
async function listFeed(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['feed', 'cursor']);
    const feed = input['feed'];
    if (feed !== 'following' && feed !== 'discover') {
        throw new https_1.HttpsError('invalid-argument', 'Choose a valid community feed.');
    }
    const cursor = parseCursor(input['cursor'], 'feed');
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, feed === 'discover' ? 'DISCOVERY' : 'FULL_ACCOUNT');
        let followedUids = [];
        if (feed === 'following') {
            const follows = await transaction.get(db.collection(`communityFollows/${uid}/following`)
                .orderBy(firestore_1.FieldPath.documentId()).limit(maxFollowedMembers + 1));
            if (follows.size > maxFollowedMembers) {
                throw new https_1.HttpsError('failed-precondition', 'The following list exceeds the supported limit.');
            }
            followedUids = follows.docs.map((item) => {
                if (item.data()?.['followerUid'] !== uid || item.data()?.['followedUid'] !== item.id) {
                    throw new https_1.HttpsError('failed-precondition', 'A following relationship requires attention.');
                }
                return item.id;
            });
            if (!followedUids.length) {
                return { items: [], hasMore: false, nextCursor: null };
            }
        }
        const authorGroups = feed === 'following'
            ? Array.from({ length: Math.ceil(followedUids.length / followQueryChunkSize) }, (_, index) => followedUids.slice(index * followQueryChunkSize, (index + 1) * followQueryChunkSize))
            : [[]];
        const snapshots = await Promise.all(authorGroups.map((authors) => {
            let query = db.collection('communityPosts')
                .where('status', '==', 'published')
                .where('audience', '==', 'community');
            if (feed === 'following')
                query = query.where('authorUid', 'in', authors);
            query = query.orderBy('publishedAt', 'desc')
                .orderBy(firestore_1.FieldPath.documentId(), 'desc');
            if (cursor) {
                query = query.startAfter(firestore_1.Timestamp.fromMillis(cursor.publishedAt), cursor.id);
            }
            return transaction.get(query.limit(feedScanLimit));
        }));
        const scannedDocs = snapshots.flatMap((snapshot) => snapshot.docs)
            .sort((left, right) => {
            const leftTime = left.data()?.['publishedAt'];
            const rightTime = right.data()?.['publishedAt'];
            const timeOrder = rightTime.toMillis() - leftTime.toMillis();
            return timeOrder || right.id.localeCompare(left.id);
        });
        const scanHasMore = snapshots.some((snapshot) => snapshot.size === feedScanLimit)
            || scannedDocs.length > feedScanLimit;
        const pageDocs = scannedDocs.slice(0, feedScanLimit);
        const candidates = pageDocs
            .map((item) => publishedPost(item.id, item.data()))
            .filter((item) => item !== null);
        const authorUids = [...new Set(candidates.map((item) => item.authorUid))];
        const [users, restrictions, settings] = authorUids.length
            ? await Promise.all([
                transaction.getAll(...authorUids.map((authorUid) => db.doc(`users/${authorUid}`))),
                transaction.getAll(...authorUids.map((authorUid) => db.doc(`userRestrictions/${authorUid}`))),
                transaction.getAll(...authorUids.map((authorUid) => db.doc(`memberDiscoverySettings/${authorUid}`))),
            ])
            : [[], [], []];
        const authorByUid = new Map();
        for (let index = 0; index < authorUids.length; index += 1) {
            const authorUid = authorUids[index];
            const user = users[index].data();
            const restriction = restrictions[index].data();
            const memberSettings = settings[index].data();
            if (user?.['accountStatus'] !== 'active'
                || (0, policy_js_1.summaryHasActiveRestriction)(restriction, authorUid, 'FULL_ACCOUNT')
                || (feed === 'discover' && (memberSettings?.['enabled'] !== true
                    || (0, policy_js_1.summaryHasActiveRestriction)(restriction, authorUid, 'DISCOVERY'))))
                continue;
            const displayName = user?.['displayName'];
            const username = user?.['username'];
            if (typeof displayName !== 'string' || !displayName.trim()
                || displayName.length > 100 || !(0, public_listings_js_1.isSafePublicText)(displayName.trim())
                || typeof username !== 'string' || !/^[a-z0-9_]{3,20}$/.test(username))
                continue;
            authorByUid.set(authorUid, { displayName: displayName.trim(), username });
        }
        const eligibleAuthors = [];
        for (const authorUid of authorByUid.keys()) {
            if (await (0, eligibility_js_1.hasVerifiedEmail)(authorUid))
                eligibleAuthors.push(authorUid);
        }
        const eligibleSet = new Set(eligibleAuthors);
        const visible = [];
        for (const item of candidates) {
            if (!eligibleSet.has(item.authorUid))
                continue;
            const block = await (0, blocking_js_1.readBlockRelationship)(transaction, db, uid, item.authorUid);
            if (block.blocked)
                continue;
            visible.push(item);
        }
        const pageItems = visible.slice(0, feedPageSize);
        const hasVisibleMore = visible.length > feedPageSize;
        const posts = pageItems.map((item) => ({
            ...item,
            author: authorByUid.get(item.authorUid),
        }));
        const [reactionSnapshots, commentSnapshots, followSnapshots] = await Promise.all([
            posts.length
                ? Promise.all(posts.map((post) => transaction.get(db.doc(`communityPosts/${post.postId}/reactions/${uid}`))))
                : Promise.resolve([]),
            posts.length
                ? Promise.all(posts.map((post) => transaction.get(db.collection(`communityPosts/${post.postId}/comments`)
                    .where('status', '==', 'active')
                    .orderBy('createdAt', 'desc')
                    .orderBy(firestore_1.FieldPath.documentId(), 'desc')
                    .limit(commentPreviewSize))))
                : Promise.resolve([]),
            posts.length
                ? Promise.all(posts.map((post) => transaction.get(db.doc(`communityFollows/${uid}/following/${post.authorUid}`))))
                : Promise.resolve([]),
        ]);
        const previewComments = commentSnapshots.flatMap((page) => page.docs);
        const commenterUids = [...new Set(previewComments.map((comment) => comment.data()?.['authorUid']).filter((commenterUid) => typeof commenterUid === 'string' && uidPattern.test(commenterUid)))];
        const commenters = commenterUids.length
            ? await transaction.getAll(...commenterUids.map((commenterUid) => db.doc(`users/${commenterUid}`)))
            : [];
        const commenterRestrictions = commenterUids.length
            ? await transaction.getAll(...commenterUids.map((commenterUid) => db.doc(`userRestrictions/${commenterUid}`)))
            : [];
        const visibleCommenterUids = new Set();
        for (let index = 0; index < commenterUids.length; index += 1) {
            const commenterUid = commenterUids[index];
            const commenter = commenters[index].data();
            const displayName = commenter?.['displayName'];
            if (commenter?.['accountStatus'] === 'active'
                && !(0, policy_js_1.summaryHasActiveRestriction)(commenterRestrictions[index].data(), commenterUid, 'FULL_ACCOUNT')
                && typeof displayName === 'string' && !!displayName.trim()
                && displayName.length <= 100 && (0, public_listings_js_1.isSafePublicText)(displayName.trim())
                && await (0, eligibility_js_1.hasVerifiedEmail)(commenterUid)
                && !(await (0, blocking_js_1.readBlockRelationship)(transaction, db, uid, commenterUid)).blocked) {
                visibleCommenterUids.add(commenterUid);
            }
        }
        const commenterByUid = new Map(commenterUids.map((commenterUid, index) => [
            commenterUid,
            visibleCommenterUids.has(commenterUid)
                ? commenters[index].data()?.['displayName']
                : null,
        ]));
        const items = posts.map((post, index) => ({
            postId: post.postId,
            body: post.body,
            author: post.author,
            createdAt: post.createdAt.toDate().toISOString(),
            publishedAt: post.publishedAt.toDate().toISOString(),
            reactionCount: post.reactionCount,
            commentCount: post.commentCount,
            likedByMe: reactionSnapshots[index].exists,
            isFollowed: feed === 'following' || followSnapshots[index].exists,
            own: post.authorUid === uid,
            comments: commentSnapshots[index].docs.flatMap((comment) => {
                const value = comment.data();
                const displayName = commenterByUid.get(value?.['authorUid']);
                if (value?.['status'] !== 'active' || typeof value['body'] !== 'string'
                    || !(0, public_listings_js_1.isSafePublicText)(value['body']) || !(value['createdAt'] instanceof firestore_1.Timestamp)
                    || typeof displayName !== 'string' || !displayName.trim()
                    || !(0, public_listings_js_1.isSafePublicText)(displayName.trim()))
                    return [];
                return [{
                        commentId: comment.id,
                        body: value['body'],
                        authorDisplayName: displayName.trim(),
                        createdAt: value['createdAt'].toDate().toISOString(),
                    }];
            }),
        }));
        let nextCursor = null;
        let hasMore = hasVisibleMore;
        if (hasVisibleMore && pageItems.length) {
            const last = pageItems[pageItems.length - 1];
            nextCursor = cursorToken({
                id: last.postId,
                publishedAt: last.publishedAt.toMillis(),
            });
        }
        else if (scanHasMore) {
            hasMore = true;
            const last = pageDocs[pageDocs.length - 1];
            const lastPublishedAt = last.data()?.['publishedAt'];
            if (!(lastPublishedAt instanceof firestore_1.Timestamp)) {
                throw new https_1.HttpsError('failed-precondition', 'The community feed requires attention.');
            }
            nextCursor = cursorToken({ id: last.id, publishedAt: lastPublishedAt.toMillis() });
        }
        return { items, hasMore, nextCursor };
    });
}
async function validatePublishedParent(transaction, db, postId, uid) {
    const postSnapshot = await transaction.get(db.doc(`communityPosts/${postId}`));
    const post = publishedPost(postId, postSnapshot.data());
    if (!post)
        throw new https_1.HttpsError('not-found', 'This community post is unavailable.');
    const author = await readEligibleMember(transaction, db, post.authorUid, false);
    if (!author)
        throw new https_1.HttpsError('not-found', 'This community post is unavailable.');
    const block = await (0, blocking_js_1.readBlockRelationship)(transaction, db, uid, post.authorUid);
    if (block.blocked)
        throw new https_1.HttpsError('permission-denied', 'This interaction is unavailable.');
    return { post, author };
}
async function readPostEngagement(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['postId']);
    const postId = input['postId'];
    if (typeof postId !== 'string' || !postIdPattern.test(postId)) {
        throw new https_1.HttpsError('invalid-argument', 'The community post ID is invalid.');
    }
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
        const { post } = await validatePublishedParent(transaction, db, postId, uid);
        const [reaction, comments] = await Promise.all([
            transaction.get(db.doc(`communityPosts/${postId}/reactions/${uid}`)),
            transaction.get(db.collection(`communityPosts/${postId}/comments`)
                .where('status', '==', 'active')
                .orderBy('createdAt', 'desc')
                .orderBy(firestore_1.FieldPath.documentId(), 'desc')
                .limit(commentPreviewSize)),
        ]);
        const commentPreview = [];
        for (const item of comments.docs) {
            const data = item.data();
            const commenterUid = data?.['authorUid'];
            if (data?.['status'] !== 'active' || typeof data['body'] !== 'string'
                || !(0, public_listings_js_1.isSafePublicText)(data['body']) || !(data['createdAt'] instanceof firestore_1.Timestamp)
                || typeof commenterUid !== 'string' || !uidPattern.test(commenterUid)) {
                continue;
            }
            if (!(await readEligibleMember(transaction, db, commenterUid, false))
                || (await (0, blocking_js_1.readBlockRelationship)(transaction, db, uid, commenterUid)).blocked) {
                continue;
            }
            commentPreview.push({
                commentId: item.id,
                body: data['body'],
                createdAt: data['createdAt'].toDate().toISOString(),
            });
        }
        return {
            reactionCount: post.reactionCount,
            commentCount: post.commentCount,
            likedByMe: reaction.exists,
            commentPreview,
        };
    });
}
async function updateFollow(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['targetUsername', 'following', 'idempotencyKey']);
    const targetUsername = input['targetUsername'];
    const following = input['following'];
    const key = input['idempotencyKey'];
    if (typeof targetUsername !== 'string' || !/^[a-z0-9_]{3,20}$/.test(targetUsername)
        || typeof following !== 'boolean' || !validIdempotencyKey(key)) {
        throw new https_1.HttpsError('invalid-argument', 'The follow request is invalid.');
    }
    const operationRef = db.doc(`communityEngagementOperations/${digest(`follow\0${uid}\0${key}`)}`);
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
        const callerProfile = await transaction.get(db.doc(`users/${uid}`));
        if (callerProfile.data()?.['username'] === targetUsername) {
            throw new https_1.HttpsError('failed-precondition', 'You cannot follow yourself.');
        }
        const operation = await transaction.get(operationRef);
        if (operation.exists) {
            const saved = operation.data();
            if (saved?.['targetUsername'] !== targetUsername || saved?.['following'] !== following) {
                throw new https_1.HttpsError('already-exists', 'This follow key was used for another action.');
            }
            return { following: saved['result'] === true };
        }
        const existingRelationships = await transaction.get(db.collection(`communityFollows/${uid}/following`)
            .where('followedUsername', '==', targetUsername).limit(2));
        if (existingRelationships.size > 1) {
            throw new https_1.HttpsError('failed-precondition', 'This following relationship requires attention.');
        }
        let targetUid = existingRelationships.docs[0]?.id ?? '';
        let relationshipRef = targetUid
            ? db.doc(`communityFollows/${uid}/following/${targetUid}`)
            : null;
        let relationship = existingRelationships.docs[0] ?? null;
        if (!relationship && following) {
            const targetMatches = await transaction.get(db.collection('publicMemberDiscovery')
                .where('username', '==', targetUsername).limit(2));
            if (targetMatches.size !== 1) {
                throw new https_1.HttpsError('not-found', 'This member is unavailable to follow.');
            }
            targetUid = targetMatches.docs[0].id;
            if (targetUid === uid)
                throw new https_1.HttpsError('failed-precondition', 'You cannot follow yourself.');
            relationshipRef = db.doc(`communityFollows/${uid}/following/${targetUid}`);
            relationship = await transaction.get(relationshipRef);
        }
        if (relationship && relationship.exists
            && (relationship.data()?.['followerUid'] !== uid
                || relationship.data()?.['followedUid'] !== targetUid
                || relationship.data()?.['followedUsername'] !== targetUsername)) {
            throw new https_1.HttpsError('failed-precondition', 'This following relationship requires attention.');
        }
        if (following && !relationship?.exists) {
            const [target, restrictions, discovery, block] = await Promise.all([
                transaction.get(db.doc(`users/${targetUid}`)),
                transaction.get(db.doc(`userRestrictions/${targetUid}`)),
                transaction.get(db.doc(`memberDiscoverySettings/${targetUid}`)),
                (0, blocking_js_1.readBlockRelationship)(transaction, db, uid, targetUid),
            ]);
            if (block.blocked)
                throw new https_1.HttpsError('failed-precondition', 'This member is unavailable to follow.');
            if (target.data()?.['accountStatus'] !== 'active'
                || discovery.data()?.['enabled'] !== true
                || (0, policy_js_1.summaryHasActiveRestriction)(restrictions.data(), targetUid, 'FULL_ACCOUNT')
                || (0, policy_js_1.summaryHasActiveRestriction)(restrictions.data(), targetUid, 'DISCOVERY')
                || !(await (0, eligibility_js_1.hasVerifiedEmail)(targetUid))) {
                throw new https_1.HttpsError('not-found', 'This member is unavailable to follow.');
            }
            const followCountRef = db.doc(`communityFollowCounts/${uid}`);
            const [follows, followCount] = await Promise.all([
                transaction.get(db.collection(`communityFollows/${uid}/following`)
                    .orderBy(firestore_1.FieldPath.documentId()).limit(maxFollowedMembers + 1)),
                transaction.get(followCountRef),
            ]);
            if (follows.size > maxFollowedMembers) {
                throw new https_1.HttpsError('failed-precondition', 'The following list exceeds the supported limit.');
            }
            const savedCount = followCount.data();
            if (followCount.exists && (savedCount?.['uid'] !== uid
                || savedCount?.['count'] !== follows.size)) {
                throw new https_1.HttpsError('failed-precondition', 'The following count requires attention.');
            }
            if (follows.size >= maxFollowedMembers) {
                throw new https_1.HttpsError('resource-exhausted', 'You reached the limit of 50 followed members.');
            }
            const now = firestore_1.Timestamp.now();
            await queueNotification(transaction, db, `follow:${digest(`follow\0${uid}\0${key}`)}`, targetUid, null, 'community_new_follower', now);
            transaction.create(relationshipRef, {
                followerUid: uid,
                followedUid: targetUid,
                followedUsername: targetUsername,
                createdAt: now,
            });
            transaction.set(followCountRef, {
                uid,
                count: follows.size + 1,
                updatedAt: now,
            });
        }
        else if (!following && relationship?.exists && relationshipRef) {
            const followCountRef = db.doc(`communityFollowCounts/${uid}`);
            const [follows, followCount] = await Promise.all([
                transaction.get(db.collection(`communityFollows/${uid}/following`)
                    .orderBy(firestore_1.FieldPath.documentId()).limit(maxFollowedMembers + 1)),
                transaction.get(followCountRef),
            ]);
            if (follows.size > maxFollowedMembers) {
                throw new https_1.HttpsError('failed-precondition', 'The following list exceeds the supported limit.');
            }
            const savedCount = followCount.data();
            if (followCount.exists && (savedCount?.['uid'] !== uid
                || savedCount?.['count'] !== follows.size)) {
                throw new https_1.HttpsError('failed-precondition', 'The following count requires attention.');
            }
            const now = firestore_1.Timestamp.now();
            transaction.delete(relationshipRef);
            transaction.set(followCountRef, {
                uid,
                count: follows.size - 1,
                updatedAt: now,
            });
        }
        const result = following && (relationship?.exists === true || targetUid !== '');
        transaction.create(operationRef, {
            actorUid: uid,
            ...(targetUid ? { targetUid } : {}),
            targetUsername,
            following,
            result,
            createdAt: firestore_1.Timestamp.now(),
            retentionAt: firestore_1.Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
        });
        return { following: result };
    });
}
async function updateReaction(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['postId', 'liked', 'idempotencyKey']);
    const { postId, liked, idempotencyKey } = input;
    if (typeof postId !== 'string' || !postIdPattern.test(postId)
        || typeof liked !== 'boolean' || !validIdempotencyKey(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The reaction request is invalid.');
    }
    const reactionRef = db.doc(`communityPosts/${postId}/reactions/${uid}`);
    const operationRef = db.doc(`communityEngagementOperations/${digest(`reaction\0${uid}\0${idempotencyKey}`)}`);
    const postRef = db.doc(`communityPosts/${postId}`);
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
        const [operation, existingReaction] = await Promise.all([
            transaction.get(operationRef),
            transaction.get(reactionRef),
        ]);
        if (operation.exists) {
            const saved = operation.data();
            if (saved?.['postId'] !== postId || saved?.['liked'] !== liked) {
                throw new https_1.HttpsError('already-exists', 'This reaction key was used for another action.');
            }
            return { liked: saved['result'] === true };
        }
        const { post } = await validatePublishedParent(transaction, db, postId, uid);
        if (existingReaction.exists
            && (existingReaction.data()?.['memberUid'] !== uid
                || !(existingReaction.data()?.['createdAt'] instanceof firestore_1.Timestamp))) {
            throw new https_1.HttpsError('failed-precondition', 'The reaction record requires attention.');
        }
        const count = post.reactionCount;
        if (!Number.isInteger(count) || count < 0) {
            throw new https_1.HttpsError('failed-precondition', 'The reaction count requires attention.');
        }
        if (!liked && existingReaction.exists && count < 1) {
            throw new https_1.HttpsError('failed-precondition', 'The reaction count requires attention.');
        }
        const changed = liked !== existingReaction.exists;
        const now = firestore_1.Timestamp.now();
        if (changed) {
            if (liked && post.authorUid !== uid) {
                await queueNotification(transaction, db, `reaction:${digest(`reaction\0${uid}\0${idempotencyKey}`)}`, post.authorUid, postId, 'community_post_liked', now);
            }
            if (liked)
                transaction.create(reactionRef, { memberUid: uid, createdAt: now });
            else
                transaction.delete(reactionRef);
            transaction.update(postRef, { reactionCount: count + (liked ? 1 : -1) });
        }
        transaction.create(operationRef, {
            actorUid: uid,
            postId,
            liked,
            result: liked,
            createdAt: now,
            retentionAt: firestore_1.Timestamp.fromMillis(now.toMillis() + 24 * 60 * 60 * 1000),
        });
        return { liked };
    });
}
async function readComments(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['postId', 'cursor']);
    const postId = input['postId'];
    if (typeof postId !== 'string' || !postIdPattern.test(postId)) {
        throw new https_1.HttpsError('invalid-argument', 'The community post ID is invalid.');
    }
    const cursor = parseCursor(input['cursor'], 'comment');
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
        await validatePublishedParent(transaction, db, postId, uid);
        let query = db.collection(`communityPosts/${postId}/comments`)
            .where('status', '==', 'active')
            .orderBy('createdAt', 'asc')
            .orderBy(firestore_1.FieldPath.documentId(), 'asc');
        if (cursor)
            query = query.startAfter(firestore_1.Timestamp.fromMillis(cursor.createdAt), cursor.id);
        const snapshot = await transaction.get(query.limit(commentPageSize + 1));
        const docs = snapshot.docs.slice(0, commentPageSize);
        const authorUids = [...new Set(docs.map((item) => item.data()?.['authorUid'])
                .filter((authorUid) => typeof authorUid === 'string' && uidPattern.test(authorUid)))];
        const [users, restrictions] = authorUids.length
            ? await Promise.all([
                transaction.getAll(...authorUids.map((authorUid) => db.doc(`users/${authorUid}`))),
                transaction.getAll(...authorUids.map((authorUid) => db.doc(`userRestrictions/${authorUid}`))),
            ])
            : [[], []];
        const authorData = new Map();
        for (let index = 0; index < authorUids.length; index += 1) {
            const authorUid = authorUids[index];
            const displayName = users[index].data()?.['displayName'];
            const username = users[index].data()?.['username'];
            if (users[index].data()?.['accountStatus'] === 'active'
                && !(0, policy_js_1.summaryHasActiveRestriction)(restrictions[index].data(), authorUid, 'FULL_ACCOUNT')
                && typeof displayName === 'string' && !!displayName.trim()
                && displayName.length <= 100 && (0, public_listings_js_1.isSafePublicText)(displayName.trim())
                && typeof username === 'string' && /^[a-z0-9_]{3,20}$/.test(username)
                && await (0, eligibility_js_1.hasVerifiedEmail)(authorUid)) {
                authorData.set(authorUid, { displayName: displayName.trim(), username });
            }
        }
        const unblockedAuthors = new Set();
        for (const authorUid of authorData.keys()) {
            if (!(await (0, blocking_js_1.readBlockRelationship)(transaction, db, uid, authorUid)).blocked) {
                unblockedAuthors.add(authorUid);
            }
        }
        const comments = docs.flatMap((item) => {
            const data = item.data();
            const author = authorData.get(data?.['authorUid']);
            if (data?.['status'] !== 'active' || typeof data['body'] !== 'string'
                || !(0, public_listings_js_1.isSafePublicText)(data['body']) || !(data['createdAt'] instanceof firestore_1.Timestamp)
                || !author || !unblockedAuthors.has(data['authorUid']))
                return [];
            return [{
                    commentId: item.id,
                    postId,
                    body: data['body'],
                    author,
                    createdAt: data['createdAt'].toDate().toISOString(),
                    updatedAt: (data['updatedAt'] instanceof firestore_1.Timestamp
                        ? data['updatedAt'] : data['createdAt']).toDate().toISOString(),
                    own: data['authorUid'] === uid,
                }];
        });
        const hasMore = snapshot.size > commentPageSize;
        const last = docs[docs.length - 1];
        const lastCreatedAt = last?.data()?.['createdAt'];
        return {
            items: comments,
            hasMore,
            nextCursor: hasMore && last && lastCreatedAt instanceof firestore_1.Timestamp
                ? cursorToken({ id: last.id, createdAt: lastCreatedAt.toMillis() })
                : null,
        };
    });
}
async function createComment(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['postId', 'body', 'idempotencyKey']);
    const { postId, idempotencyKey } = input;
    const body = typeof input['body'] === 'string' ? input['body'].trim() : '';
    if (typeof postId !== 'string' || !postIdPattern.test(postId)
        || !text(body)
        || !validIdempotencyKey(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The comment must be safe text within the 2 KiB limit.');
    }
    (0, public_listings_js_1.assertPublicTextAllowed)(body);
    const commentId = digest(`community-comment\0${postId}\0${uid}\0${idempotencyKey}`);
    const commentRef = db.doc(`communityPosts/${postId}/comments/${commentId}`);
    const postRef = db.doc(`communityPosts/${postId}`);
    const operationRef = db.doc(`communityEngagementOperations/${digest(`comment-create\0${uid}\0${idempotencyKey}`)}`);
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
        const [operation, existing] = await Promise.all([
            transaction.get(operationRef),
            transaction.get(commentRef),
        ]);
        if (operation.exists) {
            if (operation.data()?.['postId'] !== postId || operation.data()?.['commentId'] !== commentId) {
                throw new https_1.HttpsError('already-exists', 'This comment key was used for different details.');
            }
            return { commentId, postId, body: operation.data()?.['body'] ?? '' };
        }
        const { post } = await validatePublishedParent(transaction, db, postId, uid);
        if (existing.exists) {
            if (existing.data()?.['authorUid'] !== uid || existing.data()?.['body'] !== body) {
                throw new https_1.HttpsError('already-exists', 'This comment key was used for different details.');
            }
            return { commentId, postId, body };
        }
        const now = firestore_1.Timestamp.now();
        if (post.authorUid !== uid) {
            await queueNotification(transaction, db, `comment:${commentId}`, post.authorUid, postId, 'community_post_commented', now);
        }
        transaction.create(commentRef, {
            commentId,
            postId,
            authorUid: uid,
            body,
            status: 'active',
            createdAt: now,
            updatedAt: now,
        });
        transaction.update(postRef, { commentCount: post.commentCount + 1 });
        transaction.create(operationRef, {
            actorUid: uid,
            postId,
            commentId,
            body,
            action: 'create',
            createdAt: now,
            retentionAt: firestore_1.Timestamp.fromMillis(now.toMillis() + 24 * 60 * 60 * 1000),
        });
        return { commentId, postId, body };
    });
}
async function editComment(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['postId', 'commentId', 'body', 'idempotencyKey']);
    const { postId, commentId, idempotencyKey } = input;
    const body = typeof input['body'] === 'string' ? input['body'].trim() : '';
    if (typeof postId !== 'string' || !postIdPattern.test(postId)
        || typeof commentId !== 'string' || !commentIdPattern.test(commentId)
        || !text(body) || !validIdempotencyKey(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The comment update is invalid.');
    }
    (0, public_listings_js_1.assertPublicTextAllowed)(body);
    const operationRef = db.doc(`communityEngagementOperations/${digest(`comment-edit\0${uid}\0${idempotencyKey}`)}`);
    const commentRef = db.doc(`communityPosts/${postId}/comments/${commentId}`);
    const caseId = digest(`case\0communityComment\0${postId}/${commentId}`);
    const caseRef = db.doc(`moderationCases/${caseId}`);
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
        const operation = await transaction.get(operationRef);
        if (operation.exists) {
            const saved = operation.data();
            if (saved?.['postId'] !== postId || saved?.['commentId'] !== commentId
                || saved?.['body'] !== body) {
                throw new https_1.HttpsError('already-exists', 'This comment key was used for different details.');
            }
            return { commentId, postId, body };
        }
        await validatePublishedParent(transaction, db, postId, uid);
        const [commentSnapshot, moderationCase] = await Promise.all([
            transaction.get(commentRef),
            transaction.get(caseRef),
        ]);
        const comment = commentSnapshot.data();
        if (!commentSnapshot.exists || comment?.['authorUid'] !== uid
            || comment?.['status'] !== 'active') {
            throw new https_1.HttpsError('not-found', 'This comment is unavailable.');
        }
        if (moderationCase.data()?.['legalHold'] === true) {
            throw new https_1.HttpsError('failed-precondition', 'This comment cannot be edited while a legal hold is active.');
        }
        const now = firestore_1.Timestamp.now();
        transaction.update(commentRef, { body, updatedAt: now });
        transaction.create(operationRef, {
            actorUid: uid,
            postId,
            commentId,
            body,
            action: 'edit',
            createdAt: now,
            retentionAt: firestore_1.Timestamp.fromMillis(now.toMillis() + 24 * 60 * 60 * 1000),
        });
        return { commentId, postId, body };
    });
}
async function removeComment(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['postId', 'commentId', 'idempotencyKey']);
    const { postId, commentId, idempotencyKey } = input;
    if (typeof postId !== 'string' || !postIdPattern.test(postId)
        || typeof commentId !== 'string' || !commentIdPattern.test(commentId)
        || !validIdempotencyKey(idempotencyKey)) {
        throw new https_1.HttpsError('invalid-argument', 'The comment deletion request is invalid.');
    }
    const operationRef = db.doc(`communityEngagementOperations/${digest(`comment-delete\0${uid}\0${idempotencyKey}`)}`);
    const commentRef = db.doc(`communityPosts/${postId}/comments/${commentId}`);
    const postRef = db.doc(`communityPosts/${postId}`);
    const caseId = digest(`case\0communityComment\0${postId}/${commentId}`);
    const caseRef = db.doc(`moderationCases/${caseId}`);
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
        const operation = await transaction.get(operationRef);
        if (operation.exists) {
            if (operation.data()?.['postId'] !== postId || operation.data()?.['commentId'] !== commentId) {
                throw new https_1.HttpsError('already-exists', 'This comment key was used for another action.');
            }
            return { commentId, postId, deleted: true };
        }
        const [postSnapshot, commentSnapshot, moderationCase] = await Promise.all([
            transaction.get(postRef),
            transaction.get(commentRef),
            transaction.get(caseRef),
        ]);
        const postData = postSnapshot.data();
        const comment = commentSnapshot.data();
        if (!commentSnapshot.exists || comment?.['authorUid'] !== uid
            || comment?.['status'] !== 'active') {
            throw new https_1.HttpsError('not-found', 'This comment is unavailable.');
        }
        const now = firestore_1.Timestamp.now();
        if (postSnapshot.exists) {
            const currentCount = postData?.['commentCount'] ?? 0;
            if (!Number.isInteger(currentCount) || currentCount < 1) {
                throw new https_1.HttpsError('failed-precondition', 'The comment count requires attention.');
            }
            transaction.update(postRef, { commentCount: currentCount - 1 });
        }
        if (moderationCase.data()?.['legalHold'] === true) {
            transaction.update(commentRef, { status: 'deleted', updatedAt: now });
        }
        else {
            transaction.delete(commentRef);
        }
        transaction.create(operationRef, {
            actorUid: uid,
            postId,
            commentId,
            action: 'delete',
            createdAt: now,
            retentionAt: firestore_1.Timestamp.fromMillis(now.toMillis() + 24 * 60 * 60 * 1000),
        });
        return { commentId, postId, deleted: true };
    });
}
async function readNotificationPreferences(request, db) {
    const uid = caller(request);
    inputObject(request.data, []);
    await db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
    });
    const snapshot = await db.doc(`communityNotificationPreferences/${uid}`).get();
    const data = snapshot.data();
    if (snapshot.exists && (data?.['uid'] !== uid
        || Object.keys(data).some((key) => !['uid', 'followers', 'likes', 'comments', 'updatedAt'].includes(key))
        || notificationPreferences.some((key) => data[key] !== undefined && typeof data[key] !== 'boolean'))) {
        throw new https_1.HttpsError('failed-precondition', 'The notification preference record requires attention.');
    }
    return {
        followers: data?.['followers'] === true,
        likes: data?.['likes'] === true,
        comments: data?.['comments'] === true,
    };
}
async function updateNotificationPreferences(request, db) {
    const uid = caller(request);
    const input = inputObject(request.data, ['followers', 'likes', 'comments']);
    if (notificationPreferences.some((key) => typeof input[key] !== 'boolean')
        || Object.keys(input).length !== notificationPreferences.length) {
        throw new https_1.HttpsError('invalid-argument', 'Choose a value for each engagement notification preference.');
    }
    const preferencesRef = db.doc(`communityNotificationPreferences/${uid}`);
    return db.runTransaction(async (transaction) => {
        await (0, policy_js_1.assertEligible)(transaction, db, uid, 'FULL_ACCOUNT');
        const existing = await transaction.get(preferencesRef);
        if (existing.exists && existing.data()?.['uid'] !== uid) {
            throw new https_1.HttpsError('failed-precondition', 'The notification preference record requires attention.');
        }
        const preferences = {
            uid,
            followers: input['followers'],
            likes: input['likes'],
            comments: input['comments'],
            updatedAt: firestore_1.Timestamp.now(),
        };
        transaction.set(preferencesRef, preferences);
        return {
            followers: preferences.followers,
            likes: preferences.likes,
            comments: preferences.comments,
        };
    });
}
