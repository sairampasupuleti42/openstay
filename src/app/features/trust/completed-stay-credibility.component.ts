import { Component, Input } from '@angular/core';
import { MemberCredibilitySummary } from '../../core/models/trust-safety.model';

@Component({
  selector: 'app-completed-stay-credibility',
  standalone: true,
  templateUrl: './completed-stay-credibility.component.html',
  styleUrl: './completed-stay-credibility.component.scss',
})
export class CompletedStayCredibilityComponent {
  @Input({ required: true }) summary!: MemberCredibilitySummary;
}
