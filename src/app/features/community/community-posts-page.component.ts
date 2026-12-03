import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { CommunityPostOwnerView } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';

const maximumBodyBytes = 2048;

@Component({
  selector: 'app-community-posts-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './community-posts-page.component.html',
  styleUrl: './community-posts-page.component.scss',
})
export class CommunityPostsPageComponent implements OnInit {
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  private readonly service = inject(CommunityService);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly posts = signal<CommunityPostOwnerView[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly hasMore = signal(false);
  readonly selectedPostId = signal<string | null>(null);
  readonly confirmedPostId = signal<string | null>(null);
  readonly body = this.formBuilder.control('', [
    Validators.required,
    Validators.maxLength(maximumBodyBytes),
  ]);
  readonly bodyBytes = signal(0);

  ngOnInit(): void {
    void this.loadPosts();
  }

  updateBody(event: Event): void {
    if (event.target instanceof HTMLTextAreaElement) {
      this.body.setValue(event.target.value);
      this.bodyBytes.set(new TextEncoder().encode(event.target.value.trim()).length);
    }
  }

  edit(post: CommunityPostOwnerView): void {
    if (post.status === 'deleted' || this.saving()) return;
    this.selectedPostId.set(post.postId);
    this.confirmedPostId.set(null);
    this.body.setValue(post.body);
    this.bodyBytes.set(new TextEncoder().encode(post.body).length);
    this.message.set(post.status === 'published'
      ? 'Editing your post. Saving changes keeps its current community audience.'
      : 'Editing your private draft.');
    this.error.set('');
  }

  newDraft(): void {
    if (this.saving()) return;
    this.selectedPostId.set(null);
    this.confirmedPostId.set(null);
    this.body.reset('');
    this.bodyBytes.set(0);
    this.message.set('');
    this.error.set('');
  }

  async saveDraft(): Promise<void> {
    if (this.saving()) return;
    const body = this.body.value.trim();
    this.bodyBytes.set(new TextEncoder().encode(body).length);
    if (this.body.invalid || this.bodyBytes() > maximumBodyBytes) {
      this.body.markAsTouched();
      this.error.set('Enter post text within the 2 KiB limit.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      const post = this.selectedPostId()
        ? await this.service.updateDraft(this.selectedPostId()!, body, crypto.randomUUID())
        : await this.service.createDraft(body, crypto.randomUUID());
      this.selectedPostId.set(post.postId);
      this.body.setValue(post.body);
      this.replacePost(post);
      this.message.set('Your private draft was saved.');
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async publish(post: CommunityPostOwnerView): Promise<void> {
    if (this.saving() || post.status !== 'draft' || this.confirmedPostId() !== post.postId) return;
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      this.replacePost(await this.service.publish(post.postId, crypto.randomUUID()));
      this.confirmedPostId.set(null);
      this.message.set('Your post is now visible to eligible signed-in Openstay members.');
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  confirmPublish(postId: string, event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      this.confirmedPostId.set(event.target.checked ? postId : null);
    }
  }

  async unpublish(post: CommunityPostOwnerView): Promise<void> {
    if (this.saving() || post.status !== 'published') return;
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      this.replacePost(await this.service.unpublish(post.postId, crypto.randomUUID()));
      this.message.set('Your post is private again. Publish it only after confirming its audience.');
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async delete(post: CommunityPostOwnerView): Promise<void> {
    if (this.saving() || post.status === 'deleted'
        || !window.confirm('Delete this post? It will immediately become unavailable to ordinary readers.')) {
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      this.replacePost(await this.service.delete(post.postId, crypto.randomUUID()));
      if (this.selectedPostId() === post.postId) {
        this.selectedPostId.set(null);
        this.body.reset('');
        this.bodyBytes.set(0);
      }
      this.message.set('The post was deleted and is no longer available to readers.');
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async loadPosts(more = false): Promise<void> {
    if (this.loading() || (more && !this.nextCursor())) return;
    this.loading.set(true);
    this.error.set('');
    try {
      const page = await this.service.listMine(more ? this.nextCursor() : null);
      this.posts.set(more ? [...this.posts(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
      this.hasMore.set(page.hasMore);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  private replacePost(post: CommunityPostOwnerView): void {
    this.posts.update((posts) => {
      const index = posts.findIndex((item) => item.postId === post.postId);
      if (index < 0) return [post, ...posts];
      return posts.map((item) => item.postId === post.postId ? post : item);
    });
  }
}
