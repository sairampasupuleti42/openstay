import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { ConversationCursor, ConversationSummary } from '../../core/models/conversation.model';
import { ConversationService } from '../../core/services/conversation.service';

@Component({
  selector: 'app-conversation-list-page',
  imports: [DatePipe, MatButtonModule, RouterLink],
  templateUrl: './conversation-list-page.component.html',
  styleUrl: './conversation-list-page.component.scss',
})
export class ConversationListPageComponent implements OnInit {
  private readonly service = inject(ConversationService);
  readonly items = signal<ConversationSummary[]>([]);
  readonly cursor = signal<ConversationCursor | null>(null);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly error = signal('');

  ngOnInit(): void {
    void this.load();
  }

  async load(more = false): Promise<void> {
    if (this.loadingMore() || (more && !this.cursor())) return;
    this.loading.set(!more);
    this.loadingMore.set(more);
    this.error.set('');
    try {
      const page = await this.service.list(more ? this.cursor() : null);
      this.items.set(more ? [...this.items(), ...page.items] : page.items);
      this.cursor.set(page.nextCursor);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
      this.loadingMore.set(false);
    }
  }
}
