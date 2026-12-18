import cron from 'node-cron'
import { PrismaClient } from '@prisma/client'
import { publishPost } from './metaGraph'
import { log } from '../utils/logger'

const prisma = new PrismaClient()

export function startContentScheduler(): void {
  cron.schedule('* * * * *', async () => {
    try {
      const now = new Date()

      const posts = await prisma.scheduledPost.findMany({
        where: {
          status: 'pending',
          scheduledAt: { lte: now },
        },
        include: {
          user: {
            include: {
              facebookPages: true,
              facebookAccounts: true,
              instagramAccounts: true,
            },
          },
        },
      })

      for (const post of posts) {
        try {
          const mediaUrls = post.mediaUrls ? JSON.parse(post.mediaUrls) : null

          if (post.platform === 'facebook' || post.platform === 'both') {
            const page =
              (post.pageId && post.user.facebookPages.find((p) => p.pageId === post.pageId)) ||
              post.user.facebookPages[0]

            if (!page?.accessToken) {
              throw new Error('No linked Facebook page with an access token found. Connect a page first.')
            }

            await publishPost(page.pageId, post.content, mediaUrls, page.accessToken)
            log('info', 'meta_api', 'Scheduled post published to page', {
              postId: post.id,
              pageId: page.pageId,
              pageName: page.pageName,
            })
          } else {
            throw new Error(`Publishing to platform "${post.platform}" is not supported yet.`)
          }

          await prisma.scheduledPost.update({
            where: { id: post.id },
            data: {
              status: 'published',
              publishedAt: now,
            },
          })
        } catch (err) {
          await prisma.scheduledPost.update({
            where: { id: post.id },
            data: {
              status: 'failed',
              errorMessage: (err as Error).message,
            },
          })

          log('error', 'meta_api', 'Scheduled post failed', {
            postId: post.id,
            error: (err as Error).message,
          })
        }
      }
    } catch (err) {
      log('error', 'system', 'Content scheduler error', {
        error: (err as Error).message,
      })
    }
  })

  log('info', 'system', 'Content scheduler started (every minute)')
}
