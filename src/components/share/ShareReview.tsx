import { SharePicture } from './SharePicture'
import { drawReview, type ShareableReview } from '@/lib/share'

/** Your own review as a picture, and a link to it. */
export function ShareReview({
  open,
  onClose,
  review,
}: {
  open: boolean
  onClose: () => void
  review: ShareableReview
}) {
  return (
    <SharePicture
      open={open}
      onClose={onClose}
      title="Share your review"
      alt={`${review.title} by ${review.artistName}, ${review.rating} out of 5 stars, reviewed by ${review.handle}`}
      draw={() => drawReview(review)}
      text={`${review.title} by ${review.artistName}: ${review.rating}/5 on Beatboxed`}
      link={`/song/${review.songId}?review=${review.id}`}
    />
  )
}
