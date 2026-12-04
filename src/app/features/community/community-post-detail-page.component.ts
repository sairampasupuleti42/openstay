import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { distinctUntilChanged, map } from 'rxjs';
import { CommunityPostView } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';

@Component({
  selector: 'app-community-post-detail-page',
  imports: [DatePipe, RouterLink],
  templateUrl: './community-post-detail-page.component.html',
  styleUrl: './community-post-detail-page.component.scss',
})
export class CommunityPostDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(CommunityService);
  private readonly destroyRef = inject(DestroyRef);
  private activePostId = '';
  private requestGeneration = 0;
  readonly loading = signal(true);
  readonly error = signal('');
  readonly post = signal<CommunityPostView | null>(null);

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.requestGeneration++;
    });
  }

  ngOnInit(): void {
    this.route.paramMap.pipe(
      map((params) => params.get('postId') ?? ''),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((postId) => {
      this.activePostId = postId;
      if (!postId) {
        this.loading.set(false);
        this.error.set('This community post is unavailable.');
        return;
      }
      void this.load(postId);
    });
  }

  async retry(): Promise<void> {
    if (this.activePostId) await this.load(this.activePostId);
  }

  private async load(postId: string): Promise<void> {
    const requestGeneration = ++this.requestGeneration;
    this.loading.set(true);
    this.error.set('');
    this.post.set(null);
    try {
      const post = await this.service.get(postId);
      if (requestGeneration === this.requestGeneration) this.post.set(post);
    } catch (error) {
      if (requestGeneration === this.requestGeneration) {
        this.error.set(this.service.errorMessage(error));
      }
    } finally {
      if (requestGeneration === this.requestGeneration) this.loading.set(false);
    }
  }
}
