// The versioned API. Changes within v1 are additive only.
import express from 'express'
import { getSession } from '../session.js'
import { v1Errors } from './errors.js'
import { boardFileRoutes } from './board-file.js'

export const v1 = express.Router()

// Answers hold task titles: never kept by a cache.
v1.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
v1.use(getSession)
v1.use(boardFileRoutes)
v1.use(v1Errors)
