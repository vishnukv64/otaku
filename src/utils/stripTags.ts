/** Remove HTML tags, repeating until stable so nested fragments like `<scr<script>ipt>` cannot reassemble. */
export function stripTags(s: string): string {
  let prev: string
  do {
    prev = s
    s = s.replace(/<[^>]*>/g, '')
  } while (s !== prev)
  return s
}
