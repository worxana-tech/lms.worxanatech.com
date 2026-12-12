'use client'

import { createContext, useContext } from 'react'
import { defaults, brandOf } from '../lib/platform-fields'

export const BrandContext = createContext(brandOf(defaults))
export const useBrand = () => useContext(BrandContext)
