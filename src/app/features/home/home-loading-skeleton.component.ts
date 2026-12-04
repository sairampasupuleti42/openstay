import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-home-loading-skeleton',
  templateUrl: './home-loading-skeleton.component.html',
  styleUrl: './home-loading-skeleton.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomeLoadingSkeletonComponent {}
