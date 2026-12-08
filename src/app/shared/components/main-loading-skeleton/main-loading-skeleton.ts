import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-main-loading-skeleton',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './main-loading-skeleton.html',
  styleUrl: './main-loading-skeleton.scss',
})
export class MainLoadingSkeleton {}
